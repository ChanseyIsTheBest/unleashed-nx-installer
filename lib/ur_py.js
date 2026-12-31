// unleashed-nx-installer: the port's own Python shader tools (py/, tools/sync_from_port.py) in Pyodide (vendor/pyodide), behind py/page.py.
export const PY_FILES = ['deko3d_glsl.py', 'deko3d_glsl_opt.py', 'port_passes.py', 'pack_shaders.py', 'variants.py', 'predict.py', 'page.py'];

// loadPyodide: vendor/pyodide/pyodide.mjs's; readPy(name) -> Promise<text>
export async function loadPython(loadPyodide, indexURL, readPy) {
  const pyodide = await loadPyodide({ indexURL });
  pyodide.FS.mkdirTree('/py');
  for (const name of PY_FILES) pyodide.FS.writeFile('/py/' + name, await readPy(name));
  pyodide.runPython("import sys\nsys.path.insert(0, '/py')\nimport page");
  const page = pyodide.pyimport('page');
  const js = (value) => {
    if (!value?.toJs) return value;
    const out = value.toJs({ create_pyproxies: false });
    value.destroy();
    return out;
  };
  return {
    pyodide, page,
    glsl: (vulkan, pixel, name, passes) => js(page.glsl(vulkan, pixel, name, passes)),
    facts: (spirv) => js(page.facts(spirv)),
    openText: (text) => page.open_text(text),
    // variants.py's inputs: { archive (shader_decompressed.ar), recorded (pipeline_state_cache.h), lean (scene_lean_shaders.inl) }: bytes
    inputs(files, digest) {
      for (const [path, bytes] of [[page.ARCHIVE, files.archive], [page.RECORDED, files.recorded], [page.LEAN, files.lean]]) {
        pyodide.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
        pyodide.FS.writeFile(path, bytes);
      }
      page.digest = (data) => digest(data.toJs ? data.toJs() : data);
    },
    // level: { dark: 'none' | 'all', score: null or the least score of a guess } (lib/ur_shaders.js, LEVELS)
    wanted: (shaders, { dark, score }) => JSON.parse(page.wanted(JSON.stringify(shaders), dark, score ?? undefined)),
    components: (dksh, locations) => js(page.components(dksh, locations)),
  };
}
