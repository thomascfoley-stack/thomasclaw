# Third-party notices

## OpenDuet

The brief's inbox sorting (`src/server/assistant/brief/triage.ts`, `src/server/assistant/brief/sort-mail.ts`) is adapted from [CopilotKit/OpenDuet](https://github.com/CopilotKit/OpenDuet) (`openbot/server/src/openduet/triage.ts` and `brief.ts`), and the labelled set in `evals/triage/` (`emails.jsonl`, `build-set.py`) and its runner `evals/triage/run.ts` are copied or adapted from OpenDuet's `evals/triage/` at commit `fe571a4`.

```
MIT License

Copyright (c) 2026 CopilotKit

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MediaPipe

The four `.tflite` networks in `public/face/` that find a person's face on an uploaded picture are from Google's MediaPipe, unchanged apart from their file names: `close-*.tflite` and `faces-*.tflite` are `face_detection_short_range.tflite` and `face_detection_full_range.tflite` of `@mediapipe/face_detection` 0.4.1646425229, `person-*.tflite` is `selfie_segmentation.tflite` of `@mediapipe/selfie_segmentation` 0.1.1675465747, and `points-*.tflite` is `face_landmarks_detector.tflite` out of `face_landmarker.task`. Copyright Google LLC. Licensed under the Apache License, Version 2.0; the full text is in `public/face/LICENSE.txt`. The code that runs them (`tflite.ts`) is this project's own, and so is the network for drawings beside them (`drawing-*.bin`).

## Oddboro

The Bot Office's pixel art (`office-art/`, compiled into `public/office/atlas.png` and `src/app/(authenticated)/dashboard/office/_components/office-atlas.json`) is from [New-Altitude/Oddboro](https://github.com/New-Altitude/Oddboro) (`packages/sprites/`) at commit `75731c8`, with the sprite parser and PNG encoder (`office-art/src/px.ts`, `png.ts`) copied unchanged and the atlas compiler (`office-art/scripts/build.ts`) adapted from `scripts/compile.ts`. `office-art/README.md` lists what was changed and what was added. Licensed under the Apache License, Version 2.0; the full text is in `office-art/LICENSE`. Oddboro's audio is not licensed and is not included, and no right to the Oddboro name is granted or used.

```
Oddboro
Copyright 2026 New Altitude, Inc.

This product includes software developed at New Altitude, Inc.
```
