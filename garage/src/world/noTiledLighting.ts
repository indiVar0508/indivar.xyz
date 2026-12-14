// Stands in for three's `TiledLighting` and `TiledLightsNode`, which runek core 0.18 imports lazily
// for `WebGPURenderer` and three 0.186 no longer has (they became clustered lighting). The drive
// world renders with WebGL, where runek never asks for them; if it did, it catches this and warns.
throw new Error('three 0.186 has no tiled lighting');
