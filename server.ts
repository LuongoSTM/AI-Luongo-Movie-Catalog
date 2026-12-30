import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = 'gemini-3.5-flash-lite';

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
        },
        retryOptions: {
          attempts: 1
        }
      }
    });
    cachedConfigKey = configSignature;
  }
  return cachedAI;
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      const status = Number(err?.status || err?.code || 0);
      const isRetryable = status === 503 || status === 500;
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

  if (status === 429 || msg.includes('429') || msg.toLowerCase().includes('quota') || msg.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message: 'LIMITE RAGGIUNTO: Quota o troppe richieste al servizio IA. Attendi qualche istante e riprova, oppure verifica il piano della chiave in Settings > Secrets.'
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

function isAllowedExternalUrl(rawUrl: string): URL | null {
  try {
    const parsedUrl = new URL(rawUrl);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return null;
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
      return null;
    }
    return parsedUrl;
  } catch {
    return null;
  }
}

async function verifyImageUrl(rawUrl: unknown): Promise<string> {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const parsed = isAllowedExternalUrl(trimmed);
  if (!parsed) return '';

  const check = async (method: 'HEAD' | 'GET') => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(parsed.toString(), {
        method,
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; MovieMetadataFetcher/1.0)',
          Accept: 'image/*,*/*;q=0.8'
        }
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (method === 'GET' && res.body) {
        res.body.cancel().catch(() => {});
      }
      return res.ok && ct.startsWith('image/');
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  };

  if (await check('HEAD')) return parsed.toString();
  if (await check('GET')) return parsed.toString();
  return '';
}

function parseJsonFromModelText(raw: string): any {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch && fenceMatch[1]) {
      return JSON.parse(fenceMatch[1].trim());
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('INVALID_JSON_OUTPUT');
  }
}

function extractCitationSources(interaction: any): Array<{ url: string; title?: string }> {
  const seen = new Set<string>();
  const sources: Array<{ url: string; title?: string }> = [];
  for (const step of interaction?.steps ?? []) {
    if (step?.type === 'model_output') {
      for (const block of step?.content ?? []) {
        if (block?.type === 'text') {
          for (const ann of block?.annotations ?? []) {
            if (ann?.type === 'url_citation' && typeof ann.url === 'string' && !seen.has(ann.url)) {
              seen.add(ann.url);
              sources.push({
                url: ann.url,
                title: typeof ann.title === 'string' ? ann.title : undefined
              });
            }
          }
        }
      }
    }
  }
  return sources.slice(0, 6);
}

async function runInteractionWithSearchFallback(
  ai: GoogleGenAI,
  params: any
): Promise<{ interaction: any; grounded: boolean }> {
  try {
    const interaction = await withRetry(() =>
      ai.interactions.create(
        {
          ...params,
          tools: [{ type: 'google_search' }]
        },
        { timeout: 12000, maxRetries: 0 }
      )
    );
    return { interaction, grounded: true };
  } catch (err: any) {
    const status = Number(err?.status || err?.code || 0);
    const msg = extractReadableErrorMessage(err);
    const lowerMsg = msg.toLowerCase();
    const isGroundingUnavailable =
      status === 429 ||
      status === 400 ||
      msg.includes('RESOURCE_EXHAUSTED') ||
      lowerMsg.includes('google_search') ||
      lowerMsg.includes('timed out') ||
      lowerMsg.includes('timeout');
    if (!isGroundingUnavailable) {
      throw err;
    }
    console.warn('Google Search grounding unavailable, falling back to standard Gemini call:', status, msg.slice(0, 120));
    const fallbackInteraction = await withRetry(() =>
      ai.interactions.create(params, { timeout: 20000, maxRetries: 0 })
    );
    return { interaction: fallbackInteraction, grounded: false };
  }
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
        Use Google Search to verify accurate, up-to-date metadata for this movie or TV show.
        CRITICAL INSTRUCTION: You MUST provide the 'description', 'tagline', and 'genre' strictly in ${language}.
        For 'posterUrl' and 'fanartUrl', return direct public HTTPS image URLs (such as image.tmdb.org, upload.wikimedia.org, m.media-amazon.com, or fanart.tv) ONLY if you find them in search results and they point directly to an image file (.jpg, .jpeg, .png, .webp). If you cannot verify a direct image URL, return an empty string "".

        Title to search: "${title}"

        Respond ONLY with a valid JSON object with these keys:
        - name (Cleaned official title)
        - releaseDate (YYYY-MM-DD)
        - genre (Comma separated, e.g., "Azione, Fantascienza" if Italian)
        - actors (Array of up to 10 main cast objects: [{"name": "Actor Name", "role": "Character Name", "thumb": "Verified HTTPS photo URL or empty string"}])
        - director (Name of director)
        - screenwriters (Name of screenwriters)
        - tagline (Short catchy phrase in ${language})
        - description (Detailed plot summary in ${language})
        - posterUrl (Verified direct HTTPS poster image URL or empty string)
        - fanartUrl (Verified direct HTTPS landscape/backdrop image URL or empty string)
      `;

      const { interaction, grounded } = await runInteractionWithSearchFallback(ai, {
        model: MODEL_NAME,
        input: prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              releaseDate: { type: 'string' },
              genre: { type: 'string' },
              actors: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    role: { type: 'string' },
                    thumb: { type: 'string' }
                  },
                  required: ['name']
                }
              },
              director: { type: 'string' },
              screenwriters: { type: 'string' },
              tagline: { type: 'string' },
              description: { type: 'string' },
              posterUrl: { type: 'string' },
              fanartUrl: { type: 'string' }
            },
            required: ['name', 'releaseDate', 'genre', 'description']
          }
        }
      });

      const responseText = interaction.output_text;
      if (!responseText) {
        res.status(502).json({ error: "L'IA non ha restituito alcun dato. Riprova tra poco." });
        return;
      }

      const data = parseJsonFromModelText(responseText);
      const [verifiedPoster, verifiedFanart] = await Promise.all([
        verifyImageUrl(data?.posterUrl),
        verifyImageUrl(data?.fanartUrl)
      ]);
      const sources = grounded ? extractCitationSources(interaction) : [];

      res.json({
        ...data,
        posterUrl: verifiedPoster,
        fanartUrl: verifiedFanart,
        grounded,
        imageVerification: {
          posterFound: Boolean(verifiedPoster),
          fanartFound: Boolean(verifiedFanart)
        },
        sources
      });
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

      const { interaction, grounded } = await runInteractionWithSearchFallback(ai, {
        model: MODEL_NAME,
        input: prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              results: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    originalName: { type: 'string' },
                    cleanTitle: { type: 'string' },
                    year: { type: 'string' },
                    originalTitle: { type: 'string' },
                    director: { type: 'string' },
                    actors: { type: 'array', items: { type: 'string' } },
                    edition: { type: 'string' }
                  },
                  required: ['originalName', 'cleanTitle', 'year']
                }
              }
            },
            required: ['results']
          }
        }
      });

      const responseText = interaction.output_text;
      if (!responseText) {
        res.status(502).json({
          error: "L'IA non ha restituito alcun dato. Potrebbe esserci un problema temporaneo con il servizio. Riprova tra poco."
        });
        return;
      }

      const parsed = parseJsonFromModelText(responseText);
      if (!parsed.results || !Array.isArray(parsed.results)) {
        res.status(502).json({
          error: "L'Intelligenza Artificiale ha restituito dati in un formato non leggibile. Prova a riavviare l'analisi o a selezionare meno file alla volta."
        });
        return;
      }

      res.json({ results: parsed.results, grounded });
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

      const parsedUrl = isAllowedExternalUrl(rawUrl);
      if (!parsedUrl) {
        res.status(403).json({ error: 'URL non valido o host non consentito.' });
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
