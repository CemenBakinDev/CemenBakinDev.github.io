/* The one WebGL2 context the scene draws with, asked for once.

   home.js asks first, on the page's own canvas, to decide whether to load
   the scene at all; the renderer asks again with the same attributes and
   gets the same context back. One context instead of a throwaway test one
   saved 50 ms of main thread at startup. */

export const ATTRS = {
  antialias: false, alpha: false, depth: false, stencil: false,
  premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: "high-performance",
};

/* ok: WebGL2 with float render targets, which the scene needs.
   soft: drawn on the CPU (no graphics processor, or one the browser refuses),
   where a frame takes the main thread for most of a second. */
export function context(canvas) {
  try {
    const gl = canvas.getContext("webgl2", ATTRS);
    if (!gl) return { ok: false };
    const ok = !!gl.getExtension("EXT_color_buffer_float");
    let name = String(gl.getParameter(gl.RENDERER));
    /* Firefox names the real renderer here; Chrome and Safari say "WebKit
       WebGL" and keep it behind the debug extension (asked only then, as
       Firefox warns about the extension). */
    if (/^WebKit/.test(name)) {
      const d = gl.getExtension("WEBGL_debug_renderer_info");
      if (d) name = String(gl.getParameter(d.UNMASKED_RENDERER_WEBGL));
    }
    return { gl, ok, name, soft: /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/i.test(name) };
  } catch (e) { return { ok: false }; }
}
