# Time Slice Composer

Take a series of photos from the same spot (say, one every few minutes from sunset into the night), **align them automatically** in the browser, then cut them along a **projectable, rotatable pattern** and blend them into a single time-slice image or a looping GIF.

Pure front end: no backend, no build step required, and your photos never leave your machine.

**Live demo:** https://howard-yao.github.io/time-slice-composer/

![Screenshot](docs/screenshot.png)

## Features

- **Auto-alignment**: neighbouring photos are aligned pairwise on gradient images (day and night differ hugely in brightness, edges barely change) and the results are chained. A coarse-to-fine normalized cross-correlation (NCC) search finds the shift; ECC (enhanced correlation coefficient) then refines it into rotation + scale or a full perspective warp. A refinement that doesn't improve the match falls back to the shift. The largest rectangle every photo covers is kept as the crop. Modes: Off / Shift / Rotate + scale / Perspective / Points.
- **Control points**: with the Points tool, click a few static features (roof or window corners) on the reference frame; clicks snap to the nearest strong corner. Each point is tracked through the other frames, neighbour to neighbour, with sub-pixel template matching on gradient images. Step through the frames (◀ ▶ or ←/→) and drag any point that is off; your fixes are kept and frames further out are re-tracked from them. Every frame's warp is fitted from its points (rotation + scale, or perspective with 4+ points), and badly tracked points are rejected as outliers.
- **Frames from video**: pick (or drop in) a video, set a start, an end and a frame count, and evenly spaced JPEG frames are extracted and treated just like photos. The browser has to be able to decode the video; convert HEVC `.mov` files to H.264 MP4 first.
- **Slice patterns**: concentric rectangles, concentric circles, stripes, wedges and a grid. The grid can be ordered row by row, snake, column by column, diagonal, rings (outside in) or random. Slice count, center, angle and edge feather are adjustable, and time can be reversed.
- **2D projection**: the pattern is drawn on a flat plane, which is rotated (roll / pitch / yaw) in 3D and projected back with perspective. A grid can look tilted, lie flat as a floor or stand up as a side wall. Or switch to “Corners” tool and pull the four corners into any perspective.
- **Outside the plane**: areas the projected plane doesn't cover can mirror, repeat or clamp to the first/last photo.
- **Mask**: areas you paint with the brush are not sliced and come entirely from one photo of your choice — e.g. take every building from the night shot and slice only the sky.
- **Playback & GIF**: each step moves every slice on to the next photo, so time ripples outward (or inward) ring by ring. Loop as ping-pong (seamless) or wrap-around, with optional smooth transitions between steps, and export a looping GIF (built-in encoder, no dependencies).
- **Full-resolution export**: on export every original is decoded again and re-composited, producing a JPEG or PNG at full resolution. If playback is paused on a step, that step is what gets exported.

## Usage

Online: https://howard-yao.github.io/time-slice-composer/

Running locally:

```bash
# Option 1: single-file build (just double-click)
dist/time-slice.html

# Option 2: dev version (ES modules, needs a local server)
python3 -m http.server 8000      # then open http://localhost:8000
```

On Windows you can double-click `start.bat` instead of option 2; it starts the server with whichever of `py`, `python` or `npx serve` it finds.

Shooting tips: use a tripod; lock or set exposure and white balance manually; around sunset, shoot every 3–5 minutes for 10–40 frames in total.

## Deploying to GitHub Pages

1. Push this folder to the `main` branch of a repository.
2. In the repository's **Settings → Pages**, set **Source** to **GitHub Actions**.
3. From then on, every push runs `.github/workflows/pages.yml`, which runs the tests, builds the single-file version and publishes it.

## Project structure

```
index.html              UI
style.css               Styles
src/
  main.js               State, interaction, preview rendering, playback, export
  align.js              Shift search (gradient pyramid + NCC)
  ecc.js                ECC refinement, control-point tracking and fitting, warping, crop geometry
  slicer.js             Slicing: pixel → pattern space → slice index → photo index; animation loop
  projection.js         Homographies, parametric 3D projection
  gif.js                GIF encoder (median-cut quantization + dithering + LZW)
  demo.js               Procedurally generated demo material
test/*.test.mjs         Unit tests for projection, slicing, alignment, animation loops and GIF encoding (node --test)
scripts/build-single.mjs  Bundles everything into dist/time-slice.html
start.bat               Windows: start a local server
```

## How it works

For every output pixel `(x, y)`:

1. Map it back to pattern space with the inverse homography of the projection, giving `(u, v)`. The projected plane is the unit square in pattern space.
2. Evaluate `t = pattern(u, v)`. For concentric rectangles that is the relative distance to the center; for stripes, the projected length along a direction.
3. `floor(t × slices)` gives the slice index, which is spread evenly across the photos. Pixels that a boundary passes through blend the two neighbouring photos by coverage (anti-aliasing); feathering widens that blend.

Playback shifts the slice → photo mapping by one photo per step, so the whole pattern of time moves outward (or inward).

To add a new pattern, add a function returning `t` to `PATTERNS` in `src/slicer.js`.

## Limitations and ideas

- ECC refines from a shift guess, so very large rotations (more than a few degrees between neighbouring frames) or big moving objects can still defeat it. Use control points for those.
- Browsers may not decode HEIC; convert to JPEG first.
- GIFs are limited to 256 colours per frame and can get large; MP4/WebM export would be smaller and look better.

## Development

```bash
npm test          # run unit tests
npm run build     # regenerate dist/time-slice.html
```

MIT License
