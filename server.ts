import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = 'gemini-4-hydrogen';

let cachedAI: GoogleGenAI | null = null;
let cachedConfigKey = '';

function isPlaceholderKey(key: string | undefined): boolean {
  if (!key || typeof key !== 'string') return true;
  const upper = key.trim().toUpperCase();
  return (
    upper === '' ||
    upper.length < 10 ||
    upper.includes('YOUR_API_KEY') ||
    upper.includes('INSERISCI_QUI') ||
    upper.includes('MY_GEMINI_API_KEY') ||
    upper.includes('FREE TIER')
  );
}

function getServerAI(): GoogleGenAI {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.CHIAVE_PERSONALE
  ].filter((k): k is string => Boolean(k && !isPlaceholderKey(k)));

  const apiKey = (candidates.find((k) => k.trim().startsWith('AIza')) || candidates[0] || '').trim();
  if (!apiKey) {
    throw new Error('SERVER_API_KEY_MISSING');
  }

  const baseUrl = process.env.GOOGLE_GEMINI_BASE_URL || '';
  const configSignature = `${apiKey}::${baseUrl}`;

  if (!cachedAI || cachedConfigKey !== configSignature) {
    cachedAI = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    });
    cachedConfigKey = configSignature;
  }
  return cachedAI;
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      const status = err?.status || err?.code;
      const isRetryable = status === 429 || status === 503 || status === 500;
      if (!isRetryable || attempt === maxRetries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

function extractReadableErrorMessage(err: any): string {
  const raw = String(err?.message || '');
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.message) {
      return String(parsed.error.message);
    }
  } catch {
    // not JSON
  }
  return raw;
}

function mapGeminiError(err: any): { status: number; message: string; code: string } {
  if (err?.message === 'SERVER_API_KEY_MISSING') {
    return {
      status: 503,
      code: 'API_KEY_MISSING',
      message: "Servizio IA non configurato sul server. Verifica la chiave API in Settings > Secrets."
    };
  }

  const status = Number(err?.status || err?.code) || 500;
  const msg = extractReadableErrorMessage(err);

  if (msg.includes('PROXY_GENERATION_DISABLED')) {
    return {
      status: 400,
      code: 'PROXY_GENERATION_DISABLED',
      message:
        "Il proxy IA dell'anteprima ha bloccato la richiesta. Ricarica l'anteprima o verifica la chiave API in Settings > Secrets."
    };
  }

  if (status === 429 || msg.includes('429') || msg.toLowerCase().includes('quota')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message: 'LIMITE RAGGIUNTO: Troppe richieste al servizio IA. Attendi qualche istante e riprova.'
    };
  }

  if (status === 401 || status === 403 || msg.toLowerCase().includes('api key')) {
    return {
      status: 403,
      code: 'API_KEY_INVALID',
      message: 'Errore di autenticazione con il servizio IA del server. Verifica la chiave API in Settings > Secrets.'
    };
  }

  return {
    status: status >= 400 && status < 600 ? status : 500,
    code: 'GEMINI_ERROR',
    message: msg ? `Errore IA: ${msg}` : 'Errore imprevisto durante la chiamata al servizio IA.'
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/gemini/metadata', async (req: Request, res: Response) => {
    try {
      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const language =
        typeof req.body?.language === 'string' && req.body.language.trim()
          ? req.body.language.trim()
          : 'Italiano';

      if (!title) {
        res.status(400).json({ error: 'Inserisci un titolo valido per cercare i metadati.' });
        return;
      }

      const ai = getServerAI();
      const prompt = `
        Act as an expert movie database API. I will give you a movie or TV show title.
        Extract and provide the following metadata in JSON format.

        CRITICAL INSTRUCTION: You MUST provide the 'description', 'tagline', and 'genre' strictly in ${language}.

        Title to search: "${title}"

        Respond ONLY with a valid JSON object with these keys:
        - name (Cleaned original title)
        - releaseDate (YYYY-MM-DD)
        - genre (Comma separated, e.g., "Azione, Fantascienza" if Italian)
        - actors (An array of objects: [{"name": "Actor Name", "role": "Character Name", "thumb": "Direct public HTTPS photo URL"}])
        - director (Name of director)
        - screenwriters (Name of writers)
        - tagline (Short catchy phrase in ${language})
        - description (Detailed plot summary in ${language})
        - posterUrl (A direct public HTTPS URL to a high-quality movie poster image, preferably from a CDN like tmdb.org or fanart.tv)
        - fanartUrl (A direct public HTTPS URL to a high-quality movie landscape/backdrop image, preferably from a CDN like tmdb.org or fanart.tv)
      `;

      const result = await withRetry(() =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                releaseDate: { type: Type.STRING },
                genre: { type: Type.STRING },
                actors: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      role: { type: Type.STRING },
                      thumb: { type: Type.STRING }
                    },
                    required: ['name']
                  }
                },
                director: { type: Type.STRING },
                screenwriters: { type: Type.STRING },
                tagline: { type: Type.STRING },
                description: { type: Type.STRING },
                posterUrl: { type: Type.STRING },
                fanartUrl: { type: Type.STRING }
              },
              required: ['name', 'releaseDate', 'genre', 'description']
            }
          }
        })
      );

      const responseText = result.text;
      if (!responseText) {
        res.status(502).json({ error: "L'IA non ha restituito alcun dato. Riprova tra poco." });
        return;
      }

      const data = JSON.parse(responseText);
      res.json(data);
    } catch (err: any) {
      console.error('Server /api/gemini/metadata error:', err);
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/gemini/rename-analyze', async (req: Request, res: Response) => {
    try {
      const fileNames = Array.isArray(req.body?.fileNames)
        ? req.body.fileNames.filter((n: unknown): n is string => typeof n === 'string' && n.trim() !== '')
        : [];
      const retryHarder = Boolean(req.body?.retryHarder);

      if (fileNames.length === 0) {
        res.status(400).json({ error: 'Nessun nome file fornito per l\'analisi.' });
        return;
      }

      const ai = getServerAI();
      const prompt = retryHarder
        ? `I have a list of messy movie filenames that were difficult to parse previously. Please try harder to extract the actual movie title, release year, original movie title (if different), director, actors, and edition details from each filename. 
        CRITICAL INSTRUCTIONS:
        1. You MUST clean the title. Replace dots and underscores with spaces.
        2. Remove all technical tags: resolution (1080p, 720p, 4k), codecs (x264, HEVC, h264), audio tags (ITA, ENG, AC3, DTS), source (Bluray, BDRip, DVDrip), and release group names.
        3. Capitalize the title correctly (e.g., "The Matrix", not "the matrix").
        4. If the release year is missing from the filename but you recognize the movie, YOU MUST PROVIDE THE CORRECT YEAR.
        5. Provide the original movie title (e.g., the English title if the filename is in Italian).
        
        Filenames:\n${JSON.stringify(fileNames)}`
        : `I have a list of messy movie filenames. Extract the actual movie title, release year, original movie title, director, actors, and edition details. 
        CRITICAL: Clean the title by replacing dots/underscores with spaces and removing all technical tags (1080p, Bluray, x264, ITA, ENG, etc.). Capitalize correctly. If the year is missing but you know the movie, provide the year.
        
        Filenames:\n${JSON.stringify(fileNames)}`;

      const result = await withRetry(() =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                results: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      originalName: { type: Type.STRING },
                      cleanTitle: { type: Type.STRING },
                      year: { type: Type.STRING },
                      originalTitle: { type: Type.STRING },
                      director: { type: Type.STRING },
                      actors: { type: Type.ARRAY, items: { type: Type.STRING } },
                      edition: { type: Type.STRING }
                    },
                    required: ['originalName', 'cleanTitle', 'year']
                  }
                }
              },
              required: ['results']
            }
          }
        })
      );

      const responseText = result.text;
      if (!responseText) {
        res.status(502).json({
          error: "L'IA non ha restituito alcun dato. Potrebbe esserci un problema temporaneo con il servizio. Riprova tra poco."
        });
        return;
      }

      const parsed = JSON.parse(responseText);
      if (!parsed.results || !Array.isArray(parsed.results)) {
        res.status(502).json({
          error: "L'Intelligenza Artificiale ha restituito dati in un formato non leggibile. Prova a riavviare l'analisi o a selezionare meno file alla volta."
        });
        return;
      }

      res.json({ results: parsed.results });
    } catch (err: any) {
      console.error('Server /api/gemini/rename-analyze error:', err);
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.get('/api/proxy-image', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'URL mancante.' });
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl);
      } catch {
        res.status(400).json({ error: 'URL non valido.' });
        return;
      }

      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        res.status(400).json({ error: 'Protocollo non supportato.' });
        return;
      }

      const host = parsedUrl.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
        /^169\.254\./.test(host)
      ) {
        res.status(403).json({ error: 'Host non consentito.' });
        return;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const upstream = await fetch(parsedUrl.toString(), {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; MovieMetadataFetcher/1.0)',
          Accept: 'image/*,*/*;q=0.8'
        }
      });
      clearTimeout(timeout);

      if (!upstream.ok) {
        res.status(upstream.status).json({ error: 'Impossibile scaricare immagine.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      if (!contentType.toLowerCase().startsWith('image/')) {
        res.status(415).json({ error: 'La risorsa richiesta non è un immagine.' });
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.length === 0 || buf.length > 15 * 1024 * 1024) {
        res.status(413).json({ error: 'Immagine vuota o troppo grande.' });
        return;
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch (err: any) {
      res.status(502).json({ error: 'Errore proxy immagine.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false
      },
      plugins: [
        {
          name: 'disable-hmr-client-ws',
          enforce: 'post',
          transform(code, id) {
            const normalizedId = id.replace(/\\/g, '/');
            if (
              normalizedId.includes('vite/dist/client/client.mjs') &&
              code.includes('transport.connect(createHMRHandler(handleMessage));')
            ) {
              return {
                code: code.replace(
                  'transport.connect(createHMRHandler(handleMessage));',
                  '/* HMR WebSocket disabled in middleware mode */'
                ),
                map: null
              };
            }
          }
        }
      ],
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
