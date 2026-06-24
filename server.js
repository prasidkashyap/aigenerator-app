const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { v4: uuidv4 } = require('uuid');
const OpenAI = require('openai');
const axios = require('axios');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('ffmpeg-static');

dotenv.config();
ffmpeg.setFfmpegPath(ffmpegPath);

const app = express();
const port = process.env.PORT || 4200;
const openaiKey = process.env.OPENAI_API_KEY;

if (!openaiKey) {
  console.warn('WARNING: OPENAI_API_KEY not found. Set it in .env before running.');
}

const openai = new OpenAI({ apiKey: openaiKey });

app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/tmp', express.static(path.join(__dirname, 'tmp')));

const TEMP_ROOT = path.join(__dirname, 'tmp');

function ensureDirectory(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function cleanDirectory(dir) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(dir, { recursive: true });
}

function imageSize(aspect) {
  switch (aspect) {
    case '9:16':
      return '768x1280';
    case '4:5':
      return '768x960';
    default:
      return '1024x1024';
  }
}

async function generateImage(prompt, size) {
  // If a local Stable Diffusion server URL is configured, use it instead
  const localUrl = process.env.LOCAL_SD_URL; // e.g. http://127.0.0.1:7860
  if (localUrl) {
    return await localSDGenerateImage(prompt, size, localUrl);
  }

  // Fallback to OpenAI image generation
  const response = await openai.images.generate({
    model: 'gpt-image-1',
    prompt,
    size,
    quality: 'high',
    n: 1
  });

  if (!response?.data?.[0]?.b64_json) {
    throw new Error('Image API returned no image data');
  }

  return Buffer.from(response.data[0].b64_json, 'base64');
}

async function localSDGenerateImage(prompt, size, baseUrl) {
  // size is like '1024x1024' or '768x1280'
  const [widthStr, heightStr] = String(size).split('x');
  const width = parseInt(widthStr, 10) || 512;
  const height = parseInt(heightStr, 10) || 512;

  const payload = {
    prompt,
    steps: 20,
    cfg_scale: 7,
    width,
    height,
    sampler_name: 'Euler a'
  };

  // Automatic1111 txt2img endpoint
  const url = `${baseUrl.replace(/\/$/, '')}/sdapi/v1/txt2img`;
  const resp = await axios.post(url, payload, { timeout: 120000 });

  // The Automatic1111 response returns base64 images in resp.data.images
  if (!resp?.data?.images || !resp.data.images[0]) {
    throw new Error('Local SD server returned no images');
  }

  // images are returned as base64 strings
  const b64 = resp.data.images[0];
  return Buffer.from(b64, 'base64');
}

async function generateAudio(text, outPath) {
  const response = await openai.audio.speech.create({
    model: 'gpt-4o-mini-tts',
    voice: 'alloy',
    input: text
  });

  const buffer = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(outPath, buffer);
}

async function buildVideoFromFrames(framesPath, outputPath, fps = 8) {
  return new Promise((resolve, reject) => {
    ffmpeg()
      .input(path.join(framesPath, 'frame-%d.png'))
      .inputOptions([`-framerate ${fps}`])
      .outputOptions(['-pix_fmt yuv420p', '-c:v libx264', '-r 30'])
      .save(outputPath)
      .on('end', resolve)
      .on('error', reject);
  });
}

async function mergeAudioVideo(videoPath, audioPath, finalPath) {
  return new Promise((resolve, reject) => {
    ffmpeg()
      .input(videoPath)
      .input(audioPath)
      .outputOptions(['-c:v copy', '-c:a aac', '-shortest'])
      .save(finalPath)
      .on('end', resolve)
      .on('error', reject);
  });
}

app.post('/api/image', async (req, res) => {
  try {
    const { prompt, style = 'cinematic', aspect = '16:9' } = req.body;
    if (!prompt || prompt.trim().length === 0) {
      return res.status(400).json({ error: 'Prompt is required.' });
    }

    const size = imageSize(aspect);
    const buffer = await generateImage(`${prompt}, ${style}, ultra detailed, cinematic lighting`, size);
    const base64 = `data:image/png;base64,${buffer.toString('base64')}`;

    res.json({ image: base64 });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message || 'Image generation failed.' });
  }
});

function presetStyle(prompt, preset) {
  switch (preset) {
    case 'epic':
      return `${prompt}, epic scale, sweeping vistas, dramatic lighting, blockbuster feel`;
    case 'fantasy':
      return `${prompt}, enchanted atmosphere, vibrant magic, surreal fantasy styling`;
    case 'thriller':
      return `${prompt}, tense shadows, suspenseful framing, moody cinematic thriller`;
    case 'sci-fi':
      return `${prompt}, futuristic cityscapes, neon lighting, high-tech cinematic detail`;
    default:
      return `${prompt}, cinematic lighting, dramatic color grading, ultra detailed`; 
  }
}

function scenePrompt(scene, globalPrompt, preset) {
  const basePrompt = presetStyle(`${globalPrompt} - ${scene.prompt}`, preset);
  return `${basePrompt}, ${scene.angle}, ${scene.motion}, ultra-realistic, high detail, cinematic storytelling`;
}

function validateScenes(scenes) {
  if (!Array.isArray(scenes) || scenes.length === 0) {
    return [{
      prompt: 'A dramatic opening scene with cinematic lighting and strong storytelling',
      angle: 'dynamic camera angles',
      motion: 'smooth dolly',
      duration: 6
    }];
  }
  return scenes.map((scene) => ({
    prompt: (scene.prompt || '').trim() || 'A powerful cinematic scene with strong visual storytelling',
    angle: scene.angle || 'dynamic camera angles',
    motion: scene.motion || 'smooth dolly',
    duration: Math.min(15, Math.max(2, Number(scene.duration) || 6))
  }));
}

app.post('/api/video', async (req, res) => {
  try {
    const {
      prompt,
      preset = 'cinematic',
      aspect = '16:9',
      audioText,
      scenes
    } = req.body;

    if (!prompt || prompt.trim().length === 0) {
      return res.status(400).json({ error: 'Base prompt is required for the video.' });
    }

    const validScenes = validateScenes(scenes);
    const size = imageSize(aspect);
    const sessionId = uuidv4();
    const sessionDir = path.join(TEMP_ROOT, sessionId);
    const framesPath = path.join(sessionDir, 'frames');
    const videoPath = path.join(sessionDir, 'video.mp4');
    const finalVideoPath = path.join(sessionDir, 'final.mp4');

    cleanDirectory(framesPath);

    let frameIndex = 1;
    for (const scene of validScenes) {
      const frameCount = Math.max(3, Math.min(10, Math.round(scene.duration * 2)));
      for (let index = 0; index < frameCount; index += 1) {
        const framePrompt = scenePrompt(scene, prompt, preset);
        const buffer = await generateImage(`${framePrompt}, frame ${index + 1} of ${frameCount}`, size);
        const frameFile = path.join(framesPath, `frame-${frameIndex}.png`);
        fs.writeFileSync(frameFile, buffer);
        frameIndex += 1;
      }
    }

    await buildVideoFromFrames(framesPath, videoPath, 2);

    if (audioText && audioText.trim().length > 0) {
      const audioPath = path.join(sessionDir, 'audio.mp3');
      await generateAudio(audioText, audioPath);
      await mergeAudioVideo(videoPath, audioPath, finalVideoPath);
      res.json({ videoUrl: `/tmp/${sessionId}/final.mp4`, sessionId });
      return;
    }

    res.json({ videoUrl: `/tmp/${sessionId}/video.mp4`, sessionId });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message || 'Video generation failed.' });
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

ensureDirectory(TEMP_ROOT);
app.listen(port, () => {
  console.log(`AI Generator server is running on http://localhost:${port}`);
});
