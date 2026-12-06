# Time Slice Composer

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Deploy](https://github.com/howard-yao/time-slice-composer/actions/workflows/pages.yml/badge.svg)](https://github.com/howard-yao/time-slice-composer/actions/workflows/pages.yml)

**English** | [简体中文](README.zh-CN.md)

> The best answer to "when's the best time to shoot?" is "yes".

Sunrise, golden hour, blue hour. Let's take them all!

Slice up photos of the same scene shot at different times and stitch them back together, fit the whole day's worth of light in one picture.

Also for anyone who, like me, can't be bothered and afford to learn Photoshop...

Try it: https://howard-yao.github.io/time-slice-composer/

Ideas and feedback are always welcome.

![Time Slice Composer](docs/example.jpg)

<sub>Photos by [Albert Dros](https://www.albertdros.com/profile/albertdros/profile)</sub>

## Demo

Adjusting a wedge pattern:

![Wedge slices demo](docs/city-wedge.gif)

Playing the slices back as an animation:

![Playback demo](docs/city-motion.gif)

<sub>Video: [Day to Night Time Lapse of Taipei](https://www.pexels.com/video/day-to-night-time-lapse-of-taipei-6528707/) by [Timo Volz](https://www.pexels.com/@timo-volz-837240/) on Pexels</sub>

## Features

- Auto-aligns photos with NCC (shift, rotate and scale, or perspective), or you can place control points by hand
- Slices into rectangles, circles, stripes, wedges or a grid, with sharp or feathered edges. More shapes coming soon!
- Tilts the pattern in 3D
- A brush tool! Not that I know how to use it
- Loads a video and pulls evenly spaced frames from it
- Animates the slices and exports a looping GIF
- Exports at full resolution as JPEG or PNG

## Run locally

Open `dist/time-slice.html` in a browser. To run the dev version, serve the project folder:

```bash
python -m http.server 8000   # then open http://localhost:8000
```

On Windows, you can double-click `start.bat` instead.

## Development

```bash
npm test        # run unit tests
npm run build   # rebuild dist/time-slice.html
```

Pushing to `main` runs the tests and deploys the single-file build to GitHub Pages. In the repo settings, set Pages → Source to GitHub Actions.

## License

MIT
