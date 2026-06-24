# Prasid AI Generator

A local web application that converts text prompts into AI-generated images and cinematic video reels with optional audio narration.

## Features

- Prompt-based high-quality image generation
- Prompt-based video assembly from AI-generated frames
- Cinematic styling and camera-angle options
- Optional audio narration generated from text
- Built with Node.js, Express, OpenAI, and ffmpeg

## Setup

1. Install dependencies:
   ```powershell
   cd C:\Users\prasi\prasid-aigenerator-app
   npm install
   ```
2. Create a `.env` file by copying `.env.example` and adding your OpenAI API key.
3. Run the app:
   ```powershell
   npm start
   ```
4. Open `http://localhost:4200` in your browser.

## .env.example

```env
OPENAI_API_KEY=your_openai_api_key_here
PORT=4200
```

## Notes

- This app uses the OpenAI image generation API and TTS API. Make sure your key has permission for both.
- The video feature stitches a sequence of AI-generated frames into a short cinematic clip. Longer videos may require more API credits and extra rendering time.
- ffmpeg is bundled through `ffmpeg-static`, so no separate install is required for most platforms.

## Recommended usage

- Use descriptive prompts with style, mood, and scene direction.
- For videos, set duration between 8 and 30 seconds for the best prototype experience.
- Add audio narration to create a complete multimedia clip.

## Local (free) Stable Diffusion option

You can run a local Stable Diffusion server (Automatic1111 or ComfyUI) and configure this app to use it instead of OpenAI. This removes per-request API costs but requires a capable GPU and model downloads.

1. Install Automatic1111 or ComfyUI following their docs (Automatic1111 commonly runs on `http://127.0.0.1:7860`).
2. Start the local Stable Diffusion server and ensure the web UI is accessible.
3. In `c:\Users\prasi\prasid-aigenerator-app\.env` add:

```
LOCAL_SD_URL=http://127.0.0.1:7860
```

4. Restart this Node app (`npm start`). When `LOCAL_SD_URL` is set, the app will call the local `/sdapi/v1/txt2img` endpoint to generate images and stitch them into a video with `ffmpeg`.

Notes:
- Local servers may require configuring a model (e.g., SDXL, Stable Diffusion 1.5) and vram/VRAM optimizations.
- This path avoids API charges but uses local GPU resources and disk space for model files.
