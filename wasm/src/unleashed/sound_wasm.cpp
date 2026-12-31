// unleashed-nx-installer: NAME.adxo from a file NAME of the game that holds CRI ADX sounds (.csb, .cpk): the port's tools/media/adx_opus.py step by step (what the
// file is, and why, is written there; UnleashedRecomp/media/sound_file.h reads it), with libopus 1.4 itself in place of ffmpeg's libopus.
//   us_open(file, size)      how many of its sounds become Opus (0: none; -1: a table it does not read, us_error())
//   us_make(i, stereo, mono) the i-th encoded, decoded again and compared; 1, or 0: it stays ADX
//   us_finish()              the .adxo is at us_out(), us_out_size() bytes
// And the sound of a movie (.sfd), as the port's tools/media/sfd_sound.py makes it (the format: docs/SWITCH-DEKO3D.md there, "The movies' sound"):
//   us_movie_open(stereo, mono)
//   us_movie_piece(p, n, at)  the file's bytes from `at` on, piece after piece; n a multiple of 2048 but for the last one
//   us_movie_end()            how many sounds it has (0: none; -1: one that this does not handle, us_error())
//   us_movie(k), us_movie_size(k)  0: the sounds' table (its offsets count from the first byte of 3), 1: the runs, 2: what of the movie turns to zeros (doubles: offset,
//                             length), 3: each sound's table of packets and its packets
#include <emscripten/emscripten.h>
#include <opus.h>
#include <opus_private.h>  // OPUS_SET_FORCE_MODE

#include <algorithm>
#include <cmath>
#include <complex>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
constexpr uint32_t kHeaderBytes = 128, kStreamBytes = 64, kBlockBytes = 18, kBlockSamples = 32, kOpusRate = 48000, kPacket = 960, kLead = 3840, kMargin = 64;
constexpr double kShortest = 0.25;
using Sound = std::vector<float>[2];  // [channel][sample]

struct Piece {
  size_t at, start, end;
  bool loops;
  uint32_t channels, rate, cutoff, blocks;
  int next = -1;  // in g_every
};
struct Made {
  std::vector<std::vector<uint8_t>> packets;
  uint32_t skip = 0, kbits = 0;
  bool good = false;
};

const uint8_t *b;
size_t size;
std::vector<Piece> g_every;
std::vector<int> g_pieces;  // the ones that are long enough, by their place in the file
std::vector<Made> g_made;
std::vector<uint8_t> g_out;
std::string g_error;
double g_worst[3];  // delay, level, difference

uint32_t Be16(size_t p) { return uint32_t(b[p]) << 8 | b[p + 1]; }
uint32_t Be32(size_t p) { return Be16(p) << 16 | Be16(p + 2); }

uint32_t Crc32(const void *data, size_t n) {
  static uint32_t table[256];
  if (!table[1])
    for (uint32_t i = 0; i < 256; ++i) {
      uint32_t c = i;
      for (int k = 0; k < 8; ++k) c = c & 1 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
      table[i] = c;
    }
  uint32_t c = ~0u;
  for (const uint8_t *p = static_cast<const uint8_t *>(data), *e = p + n; p < e; ++p) c = table[(c ^ *p) & 255] ^ (c >> 8);
  return ~c;
}

size_t Find(size_t from) {
  static const uint8_t mark[] = {'@', 'U', 'T', 'F'};
  return from >= size ? size : size_t(std::search(b + from, b + size, mark, mark + 4) - b);
}

[[noreturn]] void Fail(const char *what, size_t at) {
  char text[128];
  std::snprintf(text, sizeof text, "%s at %zu", what, at);
  throw std::runtime_error(text);
}

// CRI's 'AAX' tables hold one or two sounds each: what plays first, what then loops.
void FindPieces() {
  static const uint32_t width[16] = {1, 1, 2, 2, 4, 4, 0, 0, 0, 0, 4, 8};
  for (size_t p = Find(0); p + 32 <= size;) {
    const size_t base = p + 8, length = Be32(p + 4), end = base + length;
    if (end > size || length < 24) { p = Find(p + 4); continue; }
    const uint32_t rowsAt = Be16(base + 2), stringsAt = Be32(base + 4), dataAt = Be32(base + 8), nameAt = Be32(base + 12), columns = Be16(base + 16), rowBytes = Be16(base + 18),
                   rows = Be32(base + 20);
    const size_t name = base + stringsAt + nameAt;
    if (name + 4 > size || std::memcmp(b + name, "AAX", 4)) { p = Find(p + 4); continue; }
    size_t q = base + 24, first = g_every.size();
    int dataColumn = -1, loopColumn = -1;
    uint32_t dataOffset = 0, loopOffset = 0, loopWidth = 0, offset = 0;
    for (uint32_t c = 0; c < columns; ++c, q += 5) {
      if (q + 5 > size) Fail("a table that is cut short", p);
      const uint32_t storage = b[q] >> 4, kind = b[q] & 15;
      if (storage != 5 || !width[kind]) Fail("an AAX table of another kind", p);
      const char *column = reinterpret_cast<const char *>(b) + base + stringsAt + Be32(q + 1);
      if (!std::strncmp(column, "data", 5)) dataColumn = int(c), dataOffset = offset;
      if (!std::strncmp(column, "lpflg", 6)) loopColumn = int(c), loopOffset = offset, loopWidth = width[kind];
      offset += width[kind];
    }
    if (dataColumn < 0 || loopColumn < 0) Fail("an AAX table of another kind", p);
    for (uint32_t r = 0; r < rows; ++r) {
      const size_t row = base + rowsAt + size_t(r) * rowBytes;
      if (row + rowBytes > size) Fail("a table that is cut short", p);
      Piece piece{};
      piece.at = base + dataAt + Be32(row + dataOffset);
      piece.end = piece.at + Be32(row + dataOffset + 4);
      for (uint32_t i = 0; i < loopWidth; ++i) piece.loops |= b[row + loopOffset + i] != 0;
      if (piece.at + 20 > size) Fail("a sound outside the file", piece.at);
      const uint8_t *h = b + piece.at;
      piece.channels = h[7];
      if (h[0] != 0x80 || h[1] || h[4] != 3 || h[5] != 0x12 || h[6] != 4 || h[19] || piece.channels < 1 || piece.channels > 2) Fail("a sound that is not plain ADX", piece.at);
      piece.start = piece.at + Be16(piece.at + 2) + 4;
      piece.rate = Be32(piece.at + 8);
      piece.cutoff = Be16(piece.at + 16);
      const size_t frame = kBlockBytes * piece.channels, stop = std::min(piece.end, size);
      const uint32_t whole = stop > piece.start ? uint32_t((stop - piece.start) / frame) : 0;
      for (piece.blocks = 0; piece.blocks < whole; ++piece.blocks) {
        bool last = false;
        for (uint32_t c = 0; c < piece.channels; ++c) last |= (b[piece.start + piece.blocks * frame + c * kBlockBytes] & 0x80) != 0;
        if (last) break;
      }
      g_every.push_back(piece);
    }
    for (size_t i = first; i < g_every.size(); ++i) g_every[i].next = g_every[i].loops ? int(i) : i + 1 < g_every.size() ? int(i + 1) : -1;
    p = Find(end);
  }
}

// One block of ADX behind what came before it, not rounded: 1.0 = 32768.
void DecodeBlock(const uint8_t *d, double c1, double c2, double (&s)[2], float *to) {
  const int scale = ((d[0] << 8 | d[1]) & 0x1FFF) + 1;
  for (uint32_t k = 0; k < kBlockSamples; ++k) {
    const int8_t nibble = int8_t(k & 1 ? uint8_t(d[2 + k / 2] << 4) : d[2 + k / 2]) >> 4;
    const double now = nibble * scale + c1 * s[0] + c2 * s[1];
    s[1] = s[0];
    s[0] = now;
    to[k] = float(now / 32768);
  }
}

// What the game's decoder gives for the piece's blocks (it does not round): 1.0 = 32768. Block by block: the longest music is 13 minutes, 300 MB as samples, and nothing
// here keeps a whole sound.
class Adx {
 public:
  explicit Adx(const Piece &piece) : p(piece) {
    const double a = std::sqrt(2.0) - std::cos(2 * M_PI * p.cutoff / p.rate), c0 = std::sqrt(2.0) - 1, c = (a - std::sqrt((a + c0) * (a - c0))) / c0;
    c1 = std::nearbyint(float(c * 8192)) / 4096, c2 = std::nearbyint(float(-(c * c) * 4096)) / 4096;
  }
  // The next block's samples at the end of `to`; false: there is none.
  bool Next(Sound &to) {
    if (block == p.blocks) return false;
    for (uint32_t ch = 0; ch < p.channels; ++ch) {
      float x[kBlockSamples];
      DecodeBlock(b + p.start + (size_t(block) * p.channels + ch) * kBlockBytes, c1, c2, s[ch], x);
      to[ch].insert(to[ch].end(), x, x + kBlockSamples);
    }
    ++block;
    return true;
  }

 private:
  const Piece &p;
  double c1, c2, s[2][2] = {};
  uint32_t block = 0;
};

void Drop(std::vector<float> &v, size_t n) { v.erase(v.begin(), v.begin() + ptrdiff_t(n)); }

double Bessel0(double x) {
  double sum = 1, term = 1;
  for (int k = 1; k < 64 && term > sum * 1e-18; ++k) sum += term *= (x / (2 * k)) * (x / (2 * k));
  return sum;
}

struct Filter {
  uint32_t num, den;
  int first;
  std::vector<std::vector<double>> rows;
};
const Filter &FilterOf(uint32_t rate, uint32_t to) {
  static std::map<uint32_t, Filter> kept;
  Filter &f = kept[rate];
  if (!f.rows.empty()) return f;
  uint32_t g = rate, h = to;
  while (h) std::swap(g %= h, h);
  f.num = rate / g;
  f.den = to / g;
  const double scale = std::min(1.0, double(to) / rate), fc = 0.97 * scale;
  const int half = int(std::ceil(16 / scale));
  f.first = half - 1;
  const double i0 = Bessel0(8.0);
  for (uint32_t p = 0; p < f.den; ++p) {
    std::vector<double> row(2 * half);
    double sum = 0;
    for (int j = 0; j < 2 * half; ++j) {
      const double d = j - f.first - double(p) / f.den, x = d / (half + 1), t = M_PI * fc * d;
      row[j] = std::abs(x) >= 1 ? 0 : fc * (t == 0 ? 1 : std::sin(t) / t) * Bessel0(8.0 * std::sqrt(1 - x * x)) / i0;
      sum += row[j];
    }
    for (double &v : row) v /= sum;
    f.rows.push_back(std::move(row));
  }
  return f;
}

// The i-th sound as the encoder gets it, at 48 kHz, from its start to its end: before it what is heard before it (its own end, for one that loops), after it what
// follows. Output sample n is at the time of input sample n * rate / 48000.
class Prepared {
 public:
  uint32_t lead, count;
  size_t length;

  explicit Prepared(int i) : p(g_every[size_t(i)]), own(p) {
    const int64_t n = int64_t(p.blocks) * kBlockSamples;
    const double ratio = double(kOpusRate) / p.rate;
    lead = p.loops ? kLead : 0;
    count = uint32_t(std::ceil(double(n) * ratio));
    const int64_t before = p.loops ? std::llrint(lead / ratio) + kMargin : kMargin, tail = int64_t(std::ceil(2 * kPacket / ratio)) + kMargin;
    if (p.loops) {
      // (Decoded once through for its end.)
      Sound end;
      const size_t keep = size_t(std::min(n, before));
      for (Adx whole(p); whole.Next(end);)
        if (end[0].size() > 4 * keep + kBlockSamples)
          for (uint32_t c = 0; c < p.channels; ++c) Drop(end[c], end[c].size() - keep);
      for (uint32_t c = 0; c < p.channels; ++c) {
        Drop(end[c], end[c].size() - keep);
        for (int64_t k = n - before; k < n; ++k) in[c].push_back(end[c][size_t((k % n + n) % n - (n - int64_t(keep)))]);
      }
    } else {
      for (uint32_t c = 0; c < p.channels; ++c) in[c].assign(kMargin, 0.0f);
    }
    Sound next;
    if (p.next >= 0 && g_every[size_t(p.next)].channels == p.channels && g_every[size_t(p.next)].rate == p.rate && g_every[size_t(p.next)].blocks)
      for (Adx first(g_every[size_t(p.next)]); int64_t(next[0].size()) < tail && first.Next(next);) {}
    for (uint32_t c = 0; c < p.channels; ++c)
      for (int64_t k = 0; k < tail; ++k) after[c].push_back(next[c].empty() ? 0.0f : next[c][size_t(k) % next[c].size()]);
    total = before + n + tail;
    same = p.rate == kOpusRate;
    f = same ? nullptr : &FilterOf(p.rate, kOpusRate);
    at = uint64_t(std::llrint(kMargin * ratio));
    length = size_t((same ? uint64_t(total) : uint64_t(total) * f->den / f->num) - at);
  }

  // The next `samples` of each channel at the end of `to`, zeros after the last.
  void Read(Sound &to, uint32_t samples) {
    for (uint32_t k = 0; k < samples; ++k, ++at, length -= length != 0) {
      if (!length) {
        for (uint32_t c = 0; c < p.channels; ++c) to[c].push_back(0.0f);
        continue;
      }
      const uint64_t place = same ? at : at * f->num;
      const int64_t first = same ? int64_t(at) : int64_t(place / f->den) - f->first;
      const int taps = same ? 1 : int(f->rows[0].size());
      Fill(first, first + taps);
      const double *row = same ? nullptr : f->rows[size_t(place % f->den)].data();
      for (uint32_t c = 0; c < p.channels; ++c) {
        const float *s = in[c].data() - base;
        if (same) { to[c].push_back(s[first]); continue; }
        double sum = 0;
        for (int64_t j = 0; j < taps; ++j)
          if (first + j >= 0 && first + j < total) sum += row[j] * s[first + j];
        to[c].push_back(float(sum));
      }
    }
  }

 private:
  const Piece &p;
  Adx own;
  Sound in, after;
  int64_t base = 0, total;  // in[c][0] is input sample `base`
  uint64_t at;
  bool same, ended = false;
  const Filter *f;

  // The input samples [from, to) into `in`; those before go when they are many.
  void Fill(int64_t from, int64_t to) {
    if (from - base > 1 << 16) {
      for (uint32_t c = 0; c < p.channels; ++c) Drop(in[c], size_t(from - base));
      base = from;
    }
    while (!ended && base + int64_t(in[0].size()) < to)
      if (!own.Next(in)) {
        for (uint32_t c = 0; c < p.channels; ++c) in[c].insert(in[c].end(), after[c].begin(), after[c].end());
        ended = true;
      }
  }
};

void Fft(std::vector<std::complex<double>> &v, bool back) {
  const size_t n = v.size();
  for (size_t i = 1, j = 0; i < n; ++i) {
    size_t bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) std::swap(v[i], v[j]);
  }
  for (size_t length = 2; length <= n; length <<= 1) {
    std::vector<std::complex<double>> w(length / 2);
    for (size_t k = 0; k < w.size(); ++k) w[k] = std::polar(1.0, (back ? 2 : -2) * M_PI * double(k) / double(length));
    for (size_t i = 0; i < n; i += length)
      for (size_t k = 0; k < length / 2; ++k) {
        const auto a = v[i + k], t = v[i + k + length / 2] * w[k];
        v[i + k] = a + t;
        v[i + k + length / 2] = a - t;
      }
  }
}

// The decoded sound y against x, sample by sample as they come: delay in samples, level in dB, the difference below the sound in dB. The delay is looked for in the
// loudest second.
class Compare {
 public:
  explicit Compare(uint32_t channels_) : channels(channels_) {}

  // The next sample of the sound, of each channel.
  void Add(const float *x, const float *y) {
    for (uint32_t c = 0; c < channels; ++c) {
      const double p = x[c], q = y[c];
      xx += p * p;
      yy += q * q;
      dd += (p - q) * (p - q);
    }
    ++count;
    now.emplace_back(x[0], y[0]);
    sum += double(x[0]) * x[0];
    if (now.size() < kOpusRate) return;
    if (sum > most) most = sum, loudest.swap(now);
    now.clear();
    sum = 0;
  }

  void Judge(double (&judged)[3]) {
    const double all = double(count) * double(channels), lx = std::sqrt(xx / all), ly = std::sqrt(yy / all);
    judged[0] = judged[1] = judged[2] = 0;
    if (lx < 1e-4) return;
    if (loudest.empty()) loudest.swap(now);  // (less than a second)
    const uint32_t n = uint32_t(loudest.size());
    size_t room = 1;
    while (room < 2 * size_t(n)) room <<= 1;
    std::vector<std::complex<double>> v(room);  // x and y together: real and imaginary part
    for (uint32_t k = 0; k < n; ++k) v[k] = {loudest[k].first, loudest[k].second};
    Fft(v, false);
    std::vector<std::complex<double>> r(room);
    for (size_t k = 0; k < room; ++k) {
      const auto p = v[k], q = std::conj(v[(room - k) % room]);
      const auto fx = (p + q) * 0.5, fy = (p - q) * std::complex<double>(0, -0.5);
      r[k] = fy * std::conj(fx);
    }
    Fft(r, true);
    size_t best = 0;
    for (size_t k = 1; k < room; ++k)
      if (r[k].real() > r[best].real()) best = k;
    judged[0] = best < room / 2 ? double(best) : double(best) - double(room);
    judged[1] = 20 * std::log10(std::max(ly, 1e-9) / lx);
    judged[2] = 20 * std::log10(std::max(std::sqrt(dd / all), 1e-9) / lx);
  }

 private:
  uint32_t channels, count = 0;
  double xx = 0, yy = 0, dd = 0, sum = 0, most = -1;
  std::vector<std::pair<float, float>> now, loudest;
};

// Opus as ffmpeg's libopus wrapper sets it up for -vbr on -compression_level 10 -application audio -frame_duration 20, each packet decoded at once and compared.
class Encoder {
 public:
  Sound x;             // the sound, with its lead: what the decoder has not given back yet
  uint32_t delay = 0;  // so many samples come out before the first
  std::function<void(uint64_t, const float *, const float *)> heard;  // each sample of the sound (without its lead): before, after

  Encoder(uint32_t channels_, uint32_t kbits, uint32_t lead_, Made &made_) : channels(channels_), lead(lead_), made(made_), compare(channels_) {
    int error = 0;
    e = opus_encoder_create(kOpusRate, int(channels), OPUS_APPLICATION_AUDIO, &error);
    d = e ? opus_decoder_create(kOpusRate, int(channels), &error) : nullptr;
    if (!d) throw std::runtime_error("the Opus encoder did not start");
    opus_encoder_ctl(e, OPUS_SET_BITRATE(int(kbits) * 1000));
    opus_encoder_ctl(e, OPUS_SET_COMPLEXITY(10));
    opus_encoder_ctl(e, OPUS_SET_VBR(1));
    opus_encoder_ctl(e, OPUS_SET_VBR_CONSTRAINT(0));
    // CELT alone, as libopus itself takes it from 64 kbit/s on: with SILK below it (the 48 kbit/s voices) libopus's own decoder, the Switch's, gives the low
    // tones up to two samples early, and the whole is 8 dB below the sound instead of 16 (ffmpeg's decoder does not show it).
    opus_encoder_ctl(e, OPUS_SET_FORCE_MODE(MODE_CELT_ONLY));
    opus_int32 ahead = 0;
    opus_encoder_ctl(e, OPUS_GET_LOOKAHEAD(&ahead));
    delay = uint32_t(ahead);
    made = {};
    made.kbits = kbits;
    made.skip = delay + lead;
    in.resize(size_t(kPacket) * channels), back.resize(in.size()), packet.resize(4000 * size_t(channels));
  }
  ~Encoder() {
    if (e) opus_encoder_destroy(e);
    if (d) opus_decoder_destroy(d);
  }
  Encoder(const Encoder &) = delete;

  // The packets for a sound of `count` samples.
  size_t Needed(uint64_t count) const { return size_t((made.skip + count + 64 + kPacket - 1) / kPacket); }
  // Whether x has the next packet's samples.
  bool Ready() const { return from + x[0].size() >= (made.packets.size() + 1) * uint64_t(kPacket); }

  // The next packet. The sound ends at `count` (more than there is: not known yet).
  void Step(uint64_t count) {
    const uint64_t at = made.packets.size() * uint64_t(kPacket);
    for (uint32_t k = 0; k < kPacket; ++k)
      for (uint32_t c = 0; c < channels; ++c) in[k * channels + c] = x[c][size_t(at - from) + k];
    const int got = opus_encode_float(e, in.data(), int(kPacket), packet.data(), opus_int32(packet.size()));
    if (got <= 0 || got > 0xFFFF || opus_decode_float(d, packet.data(), got, back.data(), int(kPacket), 0) != int(kPacket)) throw std::runtime_error("the Opus encoder failed");
    made.packets.emplace_back(packet.begin(), packet.begin() + got);
    for (uint32_t k = 0; k < kPacket; ++k) {
      if (at + k < delay) continue;
      const uint64_t place = at + k - delay;
      if (place < lead || place >= lead + count) continue;
      const float was[2] = {x[0][size_t(place - from)], channels > 1 ? x[1][size_t(place - from)] : 0.0f};
      compare.Add(was, &back[k * channels]);
      if (heard) heard(place - lead, was, &back[k * channels]);
    }
    if (const uint64_t given = at + kPacket; given > from + delay) {
      const size_t gone = size_t(given - from - delay);
      for (uint32_t c = 0; c < channels; ++c) Drop(x[c], gone);
      from += gone;
    }
  }

  // Whether it can be used.
  bool Judge(double (&judged)[3]) {
    compare.Judge(judged);
    return judged[0] == 0 && std::abs(judged[1]) <= 0.5;
  }

 private:
  OpusEncoder *e = nullptr;
  OpusDecoder *d = nullptr;
  uint32_t channels, lead;
  Made &made;
  Compare compare;
  uint64_t from = 0;  // x[c][0] is this sample
  std::vector<float> in, back;
  std::vector<uint8_t> packet;
};

bool Encode(int i, uint32_t kbits, Made &made, double (&judged)[3]) {
  Prepared p(i);
  Encoder e(g_every[size_t(i)].channels, kbits, p.lead, made);
  for (const size_t needed = e.Needed(p.count); made.packets.size() < needed;) {
    p.Read(e.x, kPacket);
    e.Step(p.count);
  }
  return e.Judge(judged);
}

template <class T> void Put(std::vector<uint8_t> &to, T v) {
  for (size_t i = 0; i < sizeof(T); ++i) to.push_back(uint8_t(uint64_t(v) >> (8 * i)));
}

std::vector<uint8_t> PacketTable(const Made &m) {
  std::vector<uint8_t> table;
  for (const auto &packet : m.packets) Put(table, uint16_t(packet.size())), Put(table, uint16_t(Crc32(packet.data(), packet.size())));
  return table;
}

void Finish() {
  std::vector<int> pieces;
  std::map<int, uint32_t> index;
  for (size_t i = 0; i < g_pieces.size(); ++i)
    if (g_made[i].good) index[g_pieces[i]] = uint32_t(pieces.size()), pieces.push_back(int(i));
  g_out.clear();
  if (pieces.empty()) return;
  // What is not the blocks of a sound, as it is.
  std::vector<uint8_t> stored;
  size_t at = 0;
  for (int i : pieces) {
    const Piece &p = g_every[g_pieces[size_t(i)]];
    if (p.start < at) throw std::runtime_error("two of its sounds share their data");
    stored.insert(stored.end(), b + at, b + p.start);
    at = p.start + size_t(p.blocks) * p.channels * kBlockBytes;
  }
  stored.insert(stored.end(), b + at, b + size);
  const uint64_t storedAt = kHeaderBytes + uint64_t(kStreamBytes) * pieces.size(), dataAt = storedAt + stored.size();
  std::vector<uint8_t> tables, data;
  uint64_t to = dataAt;
  for (int i : pieces) {
    const Piece &p = g_every[g_pieces[size_t(i)]];
    const Made &m = g_made[size_t(i)];
    const std::vector<uint8_t> table = PacketTable(m);
    uint64_t length = 0;
    for (const auto &packet : m.packets) length += packet.size();
    const auto next = p.next >= 0 ? index.find(p.next) : index.end();
    const size_t first = tables.size();
    Put(tables, uint64_t(p.start));
    Put(tables, p.blocks);
    Put(tables, uint16_t(p.channels));
    Put(tables, uint16_t(m.skip));
    Put(tables, p.rate);
    Put(tables, uint32_t(m.packets.size()));
    Put(tables, to);
    Put(tables, uint32_t(length));
    Put(tables, Crc32(table.data(), table.size()));
    Put(tables, m.kbits);
    Put(tables, next == index.end() ? 0u : next->second + 1);
    tables.resize(first + kStreamBytes);
    data.insert(data.end(), table.begin(), table.end());
    for (const auto &packet : m.packets) data.insert(data.end(), packet.begin(), packet.end());
    to += table.size() + length;
  }
  tables.insert(tables.end(), stored.begin(), stored.end());
  for (const char c : std::string("URADXO01")) g_out.push_back(uint8_t(c));
  Put(g_out, uint32_t(1));
  Put(g_out, uint32_t(pieces.size()));
  Put(g_out, uint64_t(size));
  Put(g_out, to);
  Put(g_out, uint64_t(kHeaderBytes));
  Put(g_out, storedAt);
  Put(g_out, uint64_t(stored.size()));
  Put(g_out, dataAt);
  Put(g_out, Crc32(tables.data(), tables.size()));
  Put(g_out, uint32_t(0));
  g_out.resize(kHeaderBytes - 4);
  Put(g_out, Crc32(g_out.data(), g_out.size()));
  g_out.insert(g_out.end(), tables.begin(), tables.end());
  g_out.insert(g_out.end(), data.begin(), data.end());
}

// ---- a movie's sound ----------------------------------------------------------------------------------------------------------------------------

constexpr uint32_t kSector = 2048;
constexpr uint16_t kRest = 0x8000;
constexpr float kNear = 0.97f;  // of full scale: from here on a frame gets the second layer's tags too

struct Run {
  uint64_t at;
  uint32_t place;
  uint16_t length, sound;
};

// One ADX of a stream, as its bytes come.
class Layer {
 public:
  uint32_t start = 0, channels = 0, blocks = 0;
  bool ended = false;  // at its end mark
  Sound out;           // decoded and not used yet

  void Feed(const uint8_t *p, uint32_t n, uint64_t at) {
    if (ended) return;
    if (!cuts.empty() && cuts.back().own + cuts.back().length != bytes) throw std::runtime_error("a movie's sound with a gap");
    cuts.push_back({at, bytes, n});
    bytes += n;
    raw.insert(raw.end(), p, p + n);
    size_t used = 0;
    if (!start && !Head()) return;
    if (!begun) {
      if (raw.size() < start) return;
      begun = true;
      used = start;
    }
    const size_t frame = kBlockBytes * channels;
    for (; !ended && raw.size() - used >= frame; used += frame) {
      const uint8_t *d = raw.data() + used;
      for (uint32_t c = 0; c < channels; ++c) ended |= (d[c * kBlockBytes] & 0x80) != 0;
      if (ended) break;
      for (uint32_t c = 0; c < channels; ++c) {
        float x[kBlockSamples];
        DecodeBlock(d + c * kBlockBytes, c1, c2, s[c], x);
        for (float &v : x) out[c].push_back(std::clamp(v, -1.0f, 32767.0f / 32768));
      }
      ++blocks;
    }
    raw.erase(raw.begin(), raw.begin() + ptrdiff_t(used));
  }

  // Where its bytes [first, first + count) lie in the movie: to(offset, length), one after the other.
  template <class F> void Places(uint64_t first, uint64_t count, F &&to) const {
    auto it = std::upper_bound(cuts.begin(), cuts.end(), first, [](uint64_t v, const Cut &c) { return v < c.own; });
    for (it -= it != cuts.begin(); count; ++it) {
      if (it == cuts.end()) throw std::runtime_error("a movie's sound that is cut short");
      const uint64_t skip = first - it->own, take = std::min<uint64_t>(count, it->length - skip);
      to(it->at + skip, uint32_t(take));
      first += take, count -= take;
    }
  }

 private:
  struct Cut {
    uint64_t at;
    uint32_t own, length;
  };
  std::vector<Cut> cuts;
  std::vector<uint8_t> raw;
  uint32_t bytes = 0;
  bool begun = false;
  double c1 = 0, c2 = 0, s[2][2] = {};

  bool Head() {
    if (raw.size() < 20) return false;
    const uint8_t *h = raw.data();
    const auto be = [&](int at, int n) { uint32_t v = 0; while (n--) v = v << 8 | h[at++]; return v; };
    channels = h[7];
    const uint32_t rate = be(8, 4), cutoff = be(16, 2);
    if (h[0] != 0x80 || h[1] || h[4] != 3 || h[5] != 0x12 || h[6] != 4 || h[18] != 4 || h[19] || channels < 1 || channels > 2 || rate != kOpusRate)
      throw std::runtime_error("a movie's sound that is not plain ADX");
    start = be(2, 2) + 4;
    // This decoder of the game's cuts its numbers off, where the other one rounds.
    const float a = float(std::sqrt(2.0)) - float(std::cos(double(float(cutoff) * 6.2831854820251465f / float(rate)))), c0 = float(std::sqrt(2.0)) - 1.0f,
                c = (a - std::sqrt((a - c0) * (a + c0))) / c0;
    c1 = double(int(c * 8192.0f)) / 4096;
    c2 = double(int(c * c * -4096.0f)) / 4096;
    return true;
  }
};

// One of a movie's sound streams: an ADX, or an AIX, whose three layers (front; back; centre and bass) are folded to stereo as the port's own output does it.
class Stream {
 public:
  Made made;
  std::vector<Layer> layers;
  std::vector<uint32_t> loud;  // the blocks with a sample near full scale or beyond it, before or after
  double judged[3] = {};

  Stream(int stereo_, int mono_) : stereo(stereo_), mono(mono_) {}

  void Feed(const uint8_t *p, uint32_t n, uint64_t at) {
    if (kind == Kind::Unknown) {
      if (n < 8) throw std::runtime_error("a movie's sound that starts with too little");
      kind = std::memcmp(p, "AIXF", 4) ? Kind::Adx : Kind::Aix;
      layers.resize(kind == Kind::Aix ? 3 : 1);
      pass = kind == Kind::Aix ? 8 + (uint32_t(p[4]) << 24 | uint32_t(p[5]) << 16 | uint32_t(p[6]) << 8 | p[7]) : 0;
    }
    if (kind == Kind::Adx) {
      layers[0].Feed(p, n, at);
    } else {
      while (n && !over) {
        // What lies between the layers' bytes, then the head of a packet, then its bytes.
        uint32_t take;
        if (pass) {
          take = std::min(n, pass);
          pass -= take;
        } else if (left) {
          take = std::min(n, left);
          layers[size_t(layer)].Feed(p, take, at);
          if (!(left -= take)) pass = rest;
        } else {
          take = std::min(n, uint32_t(16 - head.size()));
          head.insert(head.end(), p, p + take);
          over = head.size() >= 4 && !std::memcmp(head.data(), "AIXE", 4);
          if (!over && head.size() == 16) Packet();
        }
        p += take, at += take, n -= take;
      }
    }
    Fold();
  }

  void End() {
    if (kind == Kind::Aix && !over) throw std::runtime_error("a movie's sound without its end");
    for (const Layer &x : layers)
      if (!x.blocks || x.start != layers[0].start || x.blocks != layers[0].blocks || (kind == Kind::Aix && x.channels != 2)) throw std::runtime_error("a movie's sound whose layers differ");
    const uint64_t count = uint64_t(layers[0].blocks) * kBlockSamples;
    if (layers[0].blocks >= 1u << 21) throw std::runtime_error("a movie's sound that is too long");
    for (const size_t needed = encoder->Needed(count); made.packets.size() < needed; encoder->Step(count))
      while (!encoder->Ready())
        for (uint32_t c = 0; c < layers[0].channels; ++c) encoder->x[c].resize(encoder->x[c].size() + kPacket);
    if (!encoder->Judge(judged)) throw std::runtime_error("a movie's sound that Opus does not give back as it was");
    encoder.reset();
  }

 private:
  enum class Kind { Unknown, Adx, Aix } kind = Kind::Unknown;
  int stereo, mono;
  uint32_t pass = 0, left = 0, rest = 0;  // bytes to skip; of the packet's still to come; and behind them
  int layer = 0;
  bool over = false;
  std::vector<uint8_t> head;
  std::unique_ptr<Encoder> encoder;

  void Packet() {
    const uint8_t *h = head.data();
    const uint32_t length = uint32_t(h[4]) << 24 | uint32_t(h[5]) << 16 | uint32_t(h[6]) << 8 | h[7], used = uint32_t(h[10]) << 8 | h[11];
    if (std::memcmp(h, "AIXP", 4) || h[8] >= 3 || h[9] != 3 || length < 8 || used > length - 8) throw std::runtime_error("a movie's sound with a packet that is not known");
    layer = h[8];
    left = used;
    rest = length - 8 - used;
    if (!left) pass = rest;
    head.clear();
  }

  void Fold() {
    const uint32_t channels = layers[0].channels;
    if (!channels) return;
    if (!encoder) {
      encoder = std::make_unique<Encoder>(channels, uint32_t(channels == 2 ? stereo : mono), 0, made);
      encoder->heard = [this, channels](uint64_t place, const float *x, const float *y) {
        const uint32_t block = uint32_t(place / kBlockSamples);
        if (!loud.empty() && loud.back() == block) return;
        for (uint32_t c = 0; c < channels; ++c)
          if (std::abs(x[c]) > kNear || std::abs(y[c]) > kNear) return loud.push_back(block);
      };
    }
    size_t there = layers[0].out[0].size();
    for (const Layer &x : layers) there = std::min(there, x.channels == channels ? x.out[0].size() : 0);
    if (!there) return;
    for (uint32_t c = 0; c < channels; ++c) {
      auto &to = encoder->x[c];
      for (size_t k = 0; k < there; ++k) to.push_back(layers.size() == 1 ? layers[0].out[c][k] : layers[0].out[c][k] + layers[1].out[c][k] + 0.75f * layers[2].out[0][k]);
    }
    for (Layer &x : layers)
      for (uint32_t c = 0; c < x.channels; ++c) Drop(x.out[c], there);
    while (encoder->Ready()) encoder->Step(~0ull >> 1);
  }
};

std::map<uint32_t, Stream> g_streams;  // by their numbers
int g_stereo, g_mono;
bool g_over;
std::vector<uint8_t> g_movie[4];

void MoviePiece(const uint8_t *p, size_t n, uint64_t at) {
  for (size_t sector = 0; sector + 16 < n && !g_over; sector += kSector) {
    const uint8_t *d = p + sector;
    if (d[0] || d[1] || d[2] != 1 || (d[3] != 0xB9 && d[3] != 0xBA)) throw std::runtime_error("a movie whose packs are not a sector each");
    if (d[3] == 0xB9) { g_over = true; break; }
    const size_t end = std::min<size_t>(kSector, n - sector);
    for (size_t i = 12; i + 6 <= end && !d[i] && !d[i + 1] && d[i + 2] == 1 && d[i + 3] >= 0xBB;) {
      const uint32_t id = d[i + 3];
      const size_t next = i + 6 + (size_t(d[i + 4]) << 8 | d[i + 5]);
      if (id >= 0xC0 && id <= 0xDF) {
        if (i != 12 || next > end) throw std::runtime_error("a movie whose sound does not lie one packet to a sector");
        size_t q = i + 6;
        while (q < next && d[q] == 0xFF) ++q;
        if (q < next && d[q] >> 6 == 1) q += 2;
        const uint32_t kind = q < next ? d[q] >> 4 : 0;
        q += kind == 2 ? 5 : kind == 3 ? 10 : 1;
        if (q > next) throw std::runtime_error("a movie with a packet of sound that is not whole");
        if (q < next) g_streams.try_emplace(id, g_stereo, g_mono).first->second.Feed(d + q, uint32_t(next - q), at + sector + q);
      }
      i = next;
    }
  }
}

int MovieEnd() {
  std::vector<std::pair<uint64_t, uint32_t>> zero;
  std::vector<Run> runs;
  auto &[table, runBytes, zeroBytes, data] = g_movie;
  uint16_t index = 0;
  for (auto &[id, stream] : g_streams) {
    stream.End();
    const Layer &first = stream.layers[0];
    const uint32_t frame = first.channels * kBlockBytes;
    const uint64_t body = uint64_t(first.blocks) * frame;
    for (size_t i = 0; i < stream.layers.size(); ++i) {
      const Layer &layer = stream.layers[i];
      uint32_t place = 0;
      layer.Places(layer.start, body, [&](uint64_t at, uint32_t n) {
        zero.emplace_back(at, n);
        if (!i) runs.push_back({at, place, uint16_t(n), index});
        place += n;
      });
      if (!i) continue;
      // The first two samples of its decoder: without them zeros stay zeros.
      layer.Places(24, 8, [&](uint64_t at, uint32_t n) { zero.emplace_back(at, n); });
      if (i != 1) continue;
      // What is beyond full scale goes into the layer that is heard as the first is.
      for (const uint32_t block : stream.loud) {
        place = block * frame;
        layer.Places(layer.start + uint64_t(place), frame, [&](uint64_t at, uint32_t n) {
          Run &last = runs.back();
          if (last.sound == (index | kRest) && last.at + last.length == at && last.place + last.length == place)
            last.length = uint16_t(last.length + n);
          else
            runs.push_back({at, place, uint16_t(n), uint16_t(index | kRest)});
          place += n;
        });
      }
    }
    const std::vector<uint8_t> packets = PacketTable(stream.made);
    uint64_t length = 0;
    const uint64_t at = data.size();
    data.insert(data.end(), packets.begin(), packets.end());
    for (const auto &packet : stream.made.packets) data.insert(data.end(), packet.begin(), packet.end()), length += packet.size();
    const size_t begin = table.size();
    Put(table, uint64_t(0));
    Put(table, first.blocks);
    Put(table, uint16_t(first.channels));
    Put(table, uint16_t(stream.made.skip));
    Put(table, kOpusRate);
    Put(table, uint32_t(stream.made.packets.size()));
    Put(table, at);
    Put(table, uint32_t(length));
    Put(table, Crc32(packets.data(), packets.size()));
    Put(table, stream.made.kbits);
    Put(table, uint32_t(0));
    Put(table, id);
    Put(table, uint32_t(stream.layers.size()));
    table.resize(begin + kStreamBytes);
    for (int k = 0; k < 3; ++k) g_worst[k] = std::max(g_worst[k], k == 2 ? stream.judged[2] : std::abs(stream.judged[k]));
    ++index;
    stream.made.packets.clear();
  }
  std::sort(zero.begin(), zero.end());
  std::sort(runs.begin(), runs.end(), [](const Run &x, const Run &y) { return x.at < y.at; });
  for (const Run &run : runs) Put(runBytes, run.at), Put(runBytes, run.place), Put(runBytes, run.length), Put(runBytes, run.sound);
  zeroBytes.resize(zero.size() * 16);
  for (size_t i = 0; i < zero.size(); ++i) {
    const double pair[2] = {double(zero[i].first), double(zero[i].second)};
    std::memcpy(zeroBytes.data() + 16 * i, pair, 16);
  }
  return int(g_streams.size());
}

template <class F> int Try(F &&f) {
  try {
    return f();
  } catch (const std::exception &e) {
    g_error = e.what();
    return -1;
  }
}
}  // namespace

extern "C" {
EMSCRIPTEN_KEEPALIVE void *us_malloc(size_t n) { return malloc(n ? n : 1); }
EMSCRIPTEN_KEEPALIVE void us_free(void *p) { free(p); }
EMSCRIPTEN_KEEPALIVE const char *us_error() { return g_error.c_str(); }
EMSCRIPTEN_KEEPALIVE const char *us_version() { return opus_get_version_string(); }

EMSCRIPTEN_KEEPALIVE int us_open(const uint8_t *file, size_t n) {
  b = file;
  size = n;
  g_every.clear(), g_pieces.clear(), g_made.clear(), g_out.clear();
  std::fill(g_worst, g_worst + 3, 0.0);
  g_worst[2] = -200;
  return Try([] {
    FindPieces();
    for (size_t i = 0; i < g_every.size(); ++i)
      if (double(g_every[i].blocks) * kBlockSamples >= kShortest * g_every[i].rate && g_every[i].blocks < 1u << 21) g_pieces.push_back(int(i));
    std::stable_sort(g_pieces.begin(), g_pieces.end(), [](int x, int y) { return g_every[x].start < g_every[y].start; });
    g_made.resize(g_pieces.size());
    return int(g_pieces.size());
  });
}

EMSCRIPTEN_KEEPALIVE int us_make(int i, int stereo, int mono) {
  return Try([&] {
    const int piece = g_pieces[size_t(i)];
    const Piece &p = g_every[size_t(piece)];
    const uint32_t kbits = uint32_t(p.channels == 2 ? stereo : p.rate > 32000 ? mono : mono * 3 / 4);
    double judged[3];
    Made &m = g_made[size_t(i)];
    // Too quiet or too loud (short voices): again with more bits. One that is no better stays ADX.
    m.good = Encode(piece, kbits, m, judged) || Encode(piece, std::min(256u, kbits * 2), m, judged);
    if (m.good)
      for (int k = 0; k < 3; ++k) g_worst[k] = std::max(g_worst[k], k == 2 ? judged[2] : std::abs(judged[k]));
    return int(m.good);
  });
}

// For the tests: how the i-th comes out at this rate: 0 delay, 1 level, 2 difference.
EMSCRIPTEN_KEEPALIVE double us_judge(int i, int kbits, int which) {
  double judged[3] = {-1e9, -1e9, -1e9};
  Try([&] { Made m; return int(Encode(g_pieces[size_t(i)], uint32_t(kbits), m, judged)); });
  return judged[which];
}

EMSCRIPTEN_KEEPALIVE int us_finish() { return Try([] { Finish(); g_made.clear(); return 1; }); }
EMSCRIPTEN_KEEPALIVE const uint8_t *us_out() { return g_out.data(); }
EMSCRIPTEN_KEEPALIVE size_t us_out_size() { return g_out.size(); }
EMSCRIPTEN_KEEPALIVE double us_worst(int k) { return g_worst[k]; }

EMSCRIPTEN_KEEPALIVE void us_movie_open(int stereo, int mono) {
  g_streams.clear();
  for (auto &part : g_movie) part.clear();
  g_stereo = stereo, g_mono = mono, g_over = false;
  std::fill(g_worst, g_worst + 3, 0.0);
  g_worst[2] = -200;
}
EMSCRIPTEN_KEEPALIVE int us_movie_piece(const uint8_t *p, size_t n, double at) { return Try([&] { MoviePiece(p, n, uint64_t(at)); return 1; }); }
EMSCRIPTEN_KEEPALIVE int us_movie_end() { return Try([] { const int n = MovieEnd(); g_streams.clear(); return n; }); }
EMSCRIPTEN_KEEPALIVE const uint8_t *us_movie(int k) { return g_movie[k].data(); }
EMSCRIPTEN_KEEPALIVE size_t us_movie_size(int k) { return g_movie[k].size(); }

EMSCRIPTEN_KEEPALIVE double us_seconds() {
  double s = 0;
  for (int i : g_pieces) s += double(g_every[i].blocks) * kBlockSamples / g_every[i].rate;
  return s;
}
}
