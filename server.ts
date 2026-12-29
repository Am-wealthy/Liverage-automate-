import express from 'express';
import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Shared Gemini client for text/JSON script drafting (gemini-helium)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client required for Gemini 3.8 TTS
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const ALLOWED_VOICES = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'] as const;

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err as { status?: number; message?: string };
  const msg = raw?.message || 'Unexpected AI service error.';
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || raw?.status === 403) {
    return {
      status: 403,
      message: 'Please check your Gemini API key in Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || raw?.status === 429) {
    return {
      status: 429,
      message: 'API quota reached. Wait a moment or update your key in Settings > Secrets.',
    };
  }
  if (msg.includes('GEMINI_API_KEY') || !process.env.GEMINI_API_KEY) {
    return {
      status: 400,
      message: 'No Gemini API key is configured. Set it in Settings > Secrets to generate scripts or voiceovers.',
    };
  }
  return {
    status: typeof raw?.status === 'number' && raw.status >= 400 && raw.status < 600 ? raw.status : 500,
    message: msg,
  };
}

function isValidVoice(value: unknown): value is (typeof ALLOWED_VOICES)[number] {
  return typeof value === 'string' && ALLOWED_VOICES.includes(value as (typeof ALLOWED_VOICES)[number]);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  // Draft YouTube voiceover script + pointer item blending notes with gemini-helium
  app.post('/api/ai/script', async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(400).json({
        error: 'No Gemini API key is configured. Set it in Settings > Secrets to draft scripts.',
      });
      return;
    }

    const body = req.body ?? {};
    const roomTitle = typeof body.roomTitle === 'string' ? body.roomTitle.trim().slice(0, 120) : '';
    const sceneTitle = typeof body.sceneTitle === 'string' ? body.sceneTitle.trim().slice(0, 120) : '';
    const sceneSummary = typeof body.sceneSummary === 'string' ? body.sceneSummary.trim().slice(0, 300) : '';
    const nextSceneTitle = typeof body.nextSceneTitle === 'string' ? body.nextSceneTitle.trim().slice(0, 120) : '';
    const tone = typeof body.tone === 'string' ? body.tone.trim().slice(0, 80) : 'warm, conversational YouTube interior designer';
    const pointers = Array.isArray(body.pointers) ? body.pointers.slice(0, 8) : [];

    if (!roomTitle || !sceneTitle) {
      res.status(400).json({ error: 'Room title and stage title are required.' });
      return;
    }

    const pointerBrief = pointers
      .map(
        (p: { id?: string; label?: string; itemName?: string; materialNote?: string; x?: number; y?: number }, idx: number) =>
          `${idx + 1}. id="${String(p?.id ?? '')}" | Spot: "${String(p?.label ?? '').slice(0, 80)}" at (${Number(p?.x ?? 50)}%, ${Number(p?.y ?? 50)}%) | Item to introduce on screen first: "${String(p?.itemName ?? '').slice(0, 80)}" (${String(p?.materialNote ?? '').slice(0, 80)})`
      )
      .join('\n');

    const prompt = [
      `Write tight, engaging YouTube voiceover narration for a room makeover breakdown.`,
      `Tone: ${tone}. Keep every line natural when spoken aloud—no emojis, no hashtags, no brackets.`,
      `Room: ${roomTitle}`,
      `Current Stage: ${sceneTitle}`,
      `Stage Context: ${sceneSummary || 'Refining the room step by step so every piece blends together.'}`,
      nextSceneTitle ? `Next Revealed Stage After Changes Are Applied: ${nextSceneTitle}` : 'This is the final revealed stage.',
      pointers.length > 0
        ? `Pointers to explain in order (the viewer sees each item card pop up on screen FIRST before the room updates):\n${pointerBrief}`
        : `No individual pointers on this stage—write a strong summary intro line highlighting how the finished room blends together.`,
    ].join('\n\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction:
          'You are a veteran YouTube interior design scriptwriter. Write concise, spoken-ready narration that explains visual balance, texture, lighting, and how new items tie the room palette together.',
        generation_config: { thinking_level: 'low' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              introLine: {
                type: 'string',
                description: '1-2 spoken sentences introducing this stage of the room.',
              },
              applyTransitionNote: {
                type: 'string',
                description: '1 crisp sentence spoken right before revealing the transformed room.',
              },
              pointerScripts: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', description: 'Exact pointer id from the input.' },
                    voiceoverLine: {
                      type: 'string',
                      description: '1-2 crisp spoken sentences explaining the spot and introducing the item on screen.',
                    },
                    blendReason: {
                      type: 'string',
                      description: 'Short rationale (under 14 words) explaining why this piece blends into the room.',
                    },
                  },
                  required: ['id', 'voiceoverLine', 'blendReason'],
                },
              },
            },
            required: ['introLine', 'applyTransitionNote', 'pointerScripts'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'The model returned an empty script. Please try again.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err) {
      console.error('[/api/ai/script] error:', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Synthesize studio narration audio (WAV) using gemini-3.8-flash-lite-tts
  app.post('/api/ai/tts', async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(400).json({
        error: 'No Gemini API key is configured. Set it in Settings > Secrets to generate voiceover audio.',
      });
      return;
    }

    const body = req.body ?? {};
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 1600) : '';
    const voice = isValidVoice(body.voice) ? body.voice : 'Kore';
    const style =
      typeof body.style === 'string' && body.style.trim()
        ? body.style.trim().slice(0, 120)
        : 'Warm, articulate YouTube interior design narrator with calm pacing';

    if (!text) {
      res.status(400).json({ error: 'Voiceover text cannot be empty.' });
      return;
    }

    try {
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text,
            annotations: [
              {
                type: 'speech_metadata',
                style,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'en-US',
              voice,
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({
          error: `No audio returned (${interaction.status ?? 'unknown'}). Please try again.`,
        });
        return;
      }

      res.json({
        mimeType: audio.mime_type || 'audio/wav',
        dataUrl: `data:${audio.mime_type || 'audio/wav'};base64,${audio.data}`,
        voice,
      });
    } catch (err) {
      console.error('[/api/ai/tts] error:', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FrameStage server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
