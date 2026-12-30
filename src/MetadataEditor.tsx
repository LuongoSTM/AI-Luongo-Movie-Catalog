import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import JSZip from 'jszip';
import {
  ArrowLeft,
  Image as ImageIcon,
  Search,
  Save,
  X,
  FolderOpen,
  Upload,
  AlertCircle,
  ShieldAlert,
  Sparkles,
  Info,
  CheckCircle2,
  Download,
  HardDrive
} from 'lucide-react';
import { Logo } from './components/Logo';
import {
  embedMetadataIntoVideoFile,
  getSupportedEmbedFormat
} from './lib/videoTagger';
import type { SharedLibrary, PendingEditTarget } from './lib/sharedLibrary';

declare global {
  interface Window {
    showDirectoryPicker(options?: any): Promise<any>;
  }
}

const VIDEO_EXTENSIONS = [
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v',
  '.ts', '.m2ts', '.vob', '.3gp', '.mpg', '.mpeg', '.divx', '.xvid', '.asf', '.rmvb',
  '.iso', '.m2t', '.m1v', '.m2v', '.mp2', '.mpeg4', '.div', '.ogm', '.ogv', '.qt',
  '.rm', '.m4p', '.m4b', '.m4r', '.f4v', '.f4p', '.f4a', '.f4b',
  '.3g2', '.mod', '.tod', '.vro', '.dvr-ms', '.amv', '.mjp', '.mjpeg'
];

const DIRTY_PATTERN = /(1080p|720p|2160p|4k|bluray|bdrip|brrip|dvdrip|web-dl|webrip|x264|h264|hevc|x265|ita|eng|dts|ac3|aac|multisub|remux|xvid|divx|h265|h.264|h.265|10bit|hdr|dovi|vision|atvp|amzn|netflix|nf|dnp|dsnp|cyber|iamable|juggs|rarbg|ettv|tpx|tgx|psa|qxr|yify|yts|evans|galaxy|mkv|mp4|avi)/i;

interface Actor {
  name: string;
  role?: string;
  thumb?: string;
}

interface VideoEntry {
  name: string;
  handle: any | null;
  parentHandle: any | null;
  file?: File;
  path: string;
  relativeDir: string;
  siblingFiles?: Record<string, File>;
}

interface EditorError {
  message: string;
  diagnostic?: string;
}

interface MetadataEditorProps {
  onBack: () => void;
  sharedLibrary: SharedLibrary | null;
  onLibraryChange: (lib: SharedLibrary) => void;
  pendingEditTarget: PendingEditTarget | null;
  onConsumeEditTarget: () => void;
}

const getBaseName = (fileName: string): string => {
  const lastDot = fileName.lastIndexOf('.');
  return lastDot !== -1 ? fileName.substring(0, lastDot) : fileName;
};

const escapeXml = (unsafe: string): string => {
  return (unsafe || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
};

const normalizeDateForInput = (raw: string): string => {
  const trimmed = (raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{4}$/.test(trimmed)) return `${trimmed}-01-01`;
  return '';
};

const triggerDownload = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export default function MetadataEditor({
  onBack,
  sharedLibrary,
  onLibraryChange,
  pendingEditTarget,
  onConsumeEditTarget
}: MetadataEditorProps) {
  const [dirHandle, setDirHandle] = useState<any>(null);
  const [selectedFolderName, setSelectedFolderName] = useState<string>(sharedLibrary?.folderName || '');
  const [videoFiles, setVideoFiles] = useState<VideoEntry[]>([]);
  const [selectedVideo, setSelectedVideo] = useState<VideoEntry | null>(null);
  const [loading, setLoading] = useState(false);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [fanartUrl, setFanartUrl] = useState<string | null>(null);
  const [groundingSources, setGroundingSources] = useState<Array<{ url: string; title?: string }>>([]);
  const [imageVerificationNote, setImageVerificationNote] = useState<string>('');

  const [error, setError] = useState<EditorError | null>(null);
  const [isSecurityError, setIsSecurityError] = useState(false);
  const [isIframe, setIsIframe] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [showBatchConfirm, setShowBatchConfirm] = useState(false);
  const [bulkProgress, setBulkProgress] = useState({ current: 0, total: 0, lastFile: '' });
  const [saveStatus, setSaveStatus] = useState<{ type: 'success' | 'error' | 'warning'; message: string } | null>(null);

  // Custom batch configuration states
  const [bulkMode, setBulkMode] = useState<'embed_all' | 'embed' | 'all' | 'nfo' | 'images'>('embed_all');
  const [saveTarget, setSaveTarget] = useState<'both' | 'embed' | 'sidecar'>('both');
  const [overwriteNfo, setOverwriteNfo] = useState(false);
  const [overwriteImages, setOverwriteImages] = useState(false);
  const [activeTab, setActiveTab] = useState<'poster' | 'fanart'>('poster');
  const loadedFromSharedRef = useRef(false);

  const canUseDirectoryPicker =
    typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

  // Form State
  const [formData, setFormData] = useState({
    type: 'Movies',
    name: '',
    language: 'Italiano',
    releaseDate: '',
    genre: '',
    contentRating: 'No Rating',
    definition: 'HD',
    episodeName: '',
    actors: [] as Actor[],
    director: '',
    screenwriters: '',
    tagline: '',
    description: '',
    comments: ''
  });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const posterInputRef = useRef<HTMLInputElement>(null);
  const fanartInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIsIframe(window.self !== window.top);
  }, []);

  useEffect(() => {
    if (saveStatus) {
      const timer = setTimeout(() => setSaveStatus(null), 7000);
      return () => clearTimeout(timer);
    }
  }, [saveStatus]);

  const parseNfo = (xmlText: string) => {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlText, 'text/xml');

    const getText = (tag: string) => {
      const node = xmlDoc.getElementsByTagName(tag)[0];
      return node ? node.textContent || '' : '';
    };

    const genreNodes = xmlDoc.getElementsByTagName('genre');
    const genres: string[] = [];
    for (let i = 0; i < genreNodes.length; i++) {
      const val = genreNodes[i].textContent?.trim();
      if (val) genres.push(val);
    }

    const parsedActors: Actor[] = [];
    const actorNodes = xmlDoc.getElementsByTagName('actor');
    for (let i = 0; i < actorNodes.length; i++) {
      const node = actorNodes[i];
      const nameNode = node.getElementsByTagName('name')[0];
      const name = nameNode ? nameNode.textContent?.trim() : node.textContent?.trim();
      const role = node.getElementsByTagName('role')[0]?.textContent?.trim() || '';
      const thumb = node.getElementsByTagName('thumb')[0]?.textContent?.trim() || '';
      if (name) {
        parsedActors.push({ name, role, thumb });
      }
    }

    const rawDate =
      getText('releasedate') || getText('premiered') || getText('year');

    return {
      name: getText('title'),
      releaseDate: normalizeDateForInput(rawDate),
      description: getText('plot'),
      genre: genres.join(', '),
      director: getText('director'),
      screenwriters: getText('credits'),
      contentRating: getText('mpaa') || 'No Rating',
      actors: parsedActors,
      tagline: getText('tagline'),
      comments: getText('comments') || getText('outline')
    };
  };

  const buildNfoXml = (data: typeof formData) => {
    const actorXml = (data.actors || [])
      .map((actor: Actor) => {
        return `  <actor>
    <name>${escapeXml(actor.name || '')}</name>
    <role>${escapeXml(actor.role || '')}</role>
    <thumb>${escapeXml(actor.thumb || '')}</thumb>
  </actor>`;
      })
      .join('\n');

    const rootTag = data.type === 'TV Shows' ? 'episodedetails' : 'movie';
    const yearValue = data.releaseDate ? data.releaseDate.substring(0, 4) : '';
    const genreList = (data.genre || '')
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean);
    const genreXml =
      genreList.length > 0
        ? genreList.map((g) => `  <genre>${escapeXml(g)}</genre>`).join('\n')
        : `  <genre></genre>`;

    const episodeXml =
      data.type === 'TV Shows' && data.episodeName
        ? `  <showtitle>${escapeXml(data.episodeName)}</showtitle>\n`
        : '';

    const commentsXml = data.comments
      ? `  <comments>${escapeXml(data.comments)}</comments>\n`
      : '';

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>
<${rootTag}>
  <title>${escapeXml(data.name)}</title>
  <originaltitle>${escapeXml(data.name)}</originaltitle>
  <sorttitle>${escapeXml(data.name)}</sorttitle>
${episodeXml}  <year>${escapeXml(yearValue)}</year>
  <premiered>${escapeXml(data.releaseDate)}</premiered>
  <releasedate>${escapeXml(data.releaseDate)}</releasedate>
  <plot>${escapeXml(data.description)}</plot>
  <tagline>${escapeXml(data.tagline)}</tagline>
${genreXml}
  <director>${escapeXml(data.director)}</director>
  <credits>${escapeXml(data.screenwriters)}</credits>
  <mpaa>${escapeXml(data.contentRating || 'No Rating')}</mpaa>
${commentsXml}${actorXml}
</${rootTag}>`;
  };

  const ensureWritePermission = async (handle: any): Promise<boolean> => {
    try {
      if (!handle || typeof handle.queryPermission !== 'function') return true;
      let perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') return true;
      perm = await handle.requestPermission({ mode: 'readwrite' });
      return perm === 'granted';
    } catch {
      return false;
    }
  };

  const scanDirectoryForVideos = async (
    currentDirHandle: any,
    path = '',
    depth = 0
  ): Promise<VideoEntry[]> => {
    if (depth > 12) return [];
    let foundFiles: VideoEntry[] = [];
    const IGNORED_DIRS = [
      '.git',
      '.trashes',
      'system volume information',
      'node_modules',
      '$recycle.bin',
      'metadata',
      'backups'
    ];
    let iterations = 0;

    try {
      for await (const entry of currentDirHandle.values()) {
        iterations++;
        if (iterations % 100 === 0) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }

        if (entry.kind === 'directory') {
          const lowerName = entry.name.toLowerCase();
          if (entry.name.startsWith('.') || IGNORED_DIRS.includes(lowerName)) continue;

          const subFiles = await scanDirectoryForVideos(
            entry,
            path + entry.name + '/',
            depth + 1
          );
          foundFiles = foundFiles.concat(subFiles);
        } else if (entry.kind === 'file') {
          const lowerName = entry.name.toLowerCase();
          const hasVideoExt = VIDEO_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
          const looksLikeMovie =
            DIRTY_PATTERN.test(lowerName) &&
            !lowerName.endsWith('.txt') &&
            !lowerName.endsWith('.nfo') &&
            !lowerName.endsWith('.jpg') &&
            !lowerName.endsWith('.srt');

          if (hasVideoExt || looksLikeMovie) {
            const relDir = path.endsWith('/') ? path.slice(0, -1) : path;
            foundFiles.push({
              name: entry.name,
              handle: entry,
              parentHandle: currentDirHandle,
              path: path + entry.name,
              relativeDir: relDir
            });
          }
        }
      }
    } catch (e) {
      console.error('Error scanning directory:', e);
    }
    return foundFiles;
  };

  const parseFileListToEntries = (fileList: File[], rootNameOverride?: string) => {
    let rootFolderName = rootNameOverride || 'Cartella selezionata';
    const dirFilesMap = new Map<string, Record<string, File>>();
    const candidateVideos: {
      name: string;
      file: File;
      path: string;
      relativeDir: string;
    }[] = [];

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      const name = file.name;
      const lowerName = name.toLowerCase();
      const rawPath = ((file as any).webkitRelativePath || '').replace(/\\/g, '/');

      let path = name;
      if (rawPath) {
        const firstSlash = rawPath.indexOf('/');
        if (firstSlash !== -1) {
          if (i === 0 && !rootNameOverride) {
            rootFolderName = rawPath.substring(0, firstSlash) || rootFolderName;
          }
          path = rawPath.substring(firstSlash + 1);
        }
      }

      const lastSlash = path.lastIndexOf('/');
      const relativeDir = lastSlash !== -1 ? path.substring(0, lastSlash) : '';

      if (!dirFilesMap.has(relativeDir)) {
        dirFilesMap.set(relativeDir, {});
      }
      dirFilesMap.get(relativeDir)![lowerName] = file;

      const hasVideoExt = VIDEO_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
      const looksLikeMovie =
        DIRTY_PATTERN.test(lowerName) &&
        !lowerName.endsWith('.txt') &&
        !lowerName.endsWith('.nfo') &&
        !lowerName.endsWith('.jpg') &&
        !lowerName.endsWith('.srt');

      if (hasVideoExt || looksLikeMovie) {
        candidateVideos.push({ name, file, path, relativeDir });
      }
    }

    const foundFiles: VideoEntry[] = candidateVideos.map((v) => ({
      name: v.name,
      handle: null,
      parentHandle: null,
      file: v.file,
      path: v.path,
      relativeDir: v.relativeDir,
      siblingFiles: dirFilesMap.get(v.relativeDir) || {}
    }));

    return { foundFiles, rootFolderName };
  };

  const pickInitialVideo = (entries: VideoEntry[], target: PendingEditTarget | null) => {
    if (entries.length === 0) return null;
    if (target) {
      const byPath = entries.find((v) => v.path === target.path);
      if (byPath) return byPath;
      const byName = entries.find((v) => v.name === target.name);
      if (byName) return byName;
    }
    return entries[0];
  };

  useEffect(() => {
    if (loadedFromSharedRef.current || !sharedLibrary) return;
    loadedFromSharedRef.current = true;

    const loadShared = async () => {
      setLoading(true);
      setError(null);
      setSaveStatus(null);

      if (sharedLibrary.dirHandle) {
        setDirHandle(sharedLibrary.dirHandle);
        setSelectedFolderName(sharedLibrary.folderName);
        const vFiles = await scanDirectoryForVideos(sharedLibrary.dirHandle);
        setVideoFiles(vFiles);
        setSaveTarget('both');
        setBulkMode('embed_all');
        setLoading(false);

        const initial = pickInitialVideo(vFiles, pendingEditTarget);
        if (pendingEditTarget) onConsumeEditTarget();
        if (initial) {
          await handleVideoSelect(initial);
        } else {
          setSelectedVideo(null);
          setError({
            message: 'Nessun file video trovato in questa cartella o nelle sue sottocartelle.'
          });
        }
      } else if (sharedLibrary.fileList && sharedLibrary.fileList.length > 0) {
        setDirHandle(null);
        const { foundFiles, rootFolderName } = parseFileListToEntries(
          sharedLibrary.fileList,
          sharedLibrary.folderName
        );
        setSelectedFolderName(rootFolderName);
        setVideoFiles(foundFiles);
        setSaveTarget('embed');
        setBulkMode('all');
        setLoading(false);

        const initial = pickInitialVideo(foundFiles, pendingEditTarget);
        if (pendingEditTarget) onConsumeEditTarget();
        if (initial) {
          await handleVideoSelect(initial);
        } else {
          setSelectedVideo(null);
          setError({ message: 'Nessun file video trovato in questa cartella.' });
        }
      } else {
        setLoading(false);
      }
    };

    loadShared();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedLibrary]);

  const handleFolderSelect = async () => {
    setError(null);
    setIsSecurityError(false);
    setSaveStatus(null);

    if (isIframe || !canUseDirectoryPicker) {
      fileInputRef.current?.click();
      return;
    }

    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      const folderLabel = handle.name || 'Cartella selezionata';
      setDirHandle(handle);
      setSelectedFolderName(folderLabel);
      onLibraryChange({ folderName: folderLabel, dirHandle: handle, fileList: null });

      setLoading(true);
      const vFiles = await scanDirectoryForVideos(handle);
      setLoading(false);

      setVideoFiles(vFiles);
      setSaveTarget('both');
      setBulkMode('embed_all');
      if (vFiles.length > 0) {
        await handleVideoSelect(vFiles[0]);
      } else {
        setSelectedVideo(null);
        setError({
          message:
            'Nessun file video trovato in questa cartella o nelle sue sottocartelle.'
        });
      }
    } catch (err: any) {
      setLoading(false);
      console.error('Errore selezione cartella:', err);
      if (
        err.name === 'SecurityError' ||
        err.message?.includes('Cross origin sub frames')
      ) {
        fileInputRef.current?.click();
      } else if (err.name !== 'AbortError') {
        setError({
          message: `Errore durante la selezione: ${
            err.message || 'Impossibile accedere alla cartella'
          }. Assicurati di non selezionare un'intera unità di sistema (es. C:).`
        });
      }
    }
  };

  const handleManualMetadataSelection = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const filesArray: File[] = Array.from(fileList as FileList);
    e.target.value = '';

    setLoading(true);
    setError(null);
    setSaveStatus(null);
    setDirHandle(null);

    const { foundFiles, rootFolderName } = parseFileListToEntries(filesArray);
    setSelectedFolderName(rootFolderName);
    setVideoFiles(foundFiles);
    setSaveTarget('embed');
    setBulkMode('all');
    onLibraryChange({ folderName: rootFolderName, dirHandle: null, fileList: filesArray });
    setLoading(false);

    if (foundFiles.length > 0) {
      await handleVideoSelect(foundFiles[0]);
    } else {
      setSelectedVideo(null);
      setError({ message: 'Nessun file video trovato in questa cartella.' });
    }
  };

  const handleVideoSelect = async (video: VideoEntry) => {
    setSelectedVideo(video);
    setLoading(true);
    setSaveStatus(null);
    const baseName = getBaseName(video.name);

    // Reset form with default name
    setFormData((prev) => ({
      ...prev,
      name: baseName,
      description: '',
      genre: '',
      director: '',
      screenwriters: '',
      contentRating: 'No Rating',
      actors: [] as Actor[],
      tagline: '',
      releaseDate: '',
      comments: ''
    }));
    setPosterUrl(null);
    setFanartUrl(null);
    setGroundingSources([]);
    setImageVerificationNote('');

    try {
      const posterExtensions = ['.jpg', '.jpeg', '.png', '.webp'];
      const posterNames = [`${baseName}-poster`, 'poster', 'folder', baseName];
      const fanartNames = [
        `${baseName}-fanart`,
        'fanart',
        'backdrop',
        `${baseName}-backdrop`
      ];

      if (video.parentHandle) {
        // 1. Cerca file NFO via FileSystemDirectoryHandle
        let nfoHandle: any = null;
        try {
          nfoHandle = await video.parentHandle.getFileHandle(`${baseName}.nfo`);
        } catch {
          try {
            nfoHandle = await video.parentHandle.getFileHandle('movie.nfo');
          } catch {
            /* No NFO */
          }
        }

        if (nfoHandle) {
          const file = await nfoHandle.getFile();
          const text = await file.text();
          const nfoData = parseNfo(text);
          setFormData((prev) => ({
            ...prev,
            ...nfoData,
            name: nfoData.name || baseName
          }));
        }

        // 2. Cerca Poster
        let foundPoster = false;
        for (const pName of posterNames) {
          for (const ext of posterExtensions) {
            try {
              const pHandle = await video.parentHandle.getFileHandle(`${pName}${ext}`);
              const pFile = await pHandle.getFile();
              setPosterUrl(URL.createObjectURL(pFile));
              foundPoster = true;
              break;
            } catch {
              continue;
            }
          }
          if (foundPoster) break;
        }

        // 3. Cerca Fanart / Sfondo
        let foundFanart = false;
        for (const fName of fanartNames) {
          for (const ext of posterExtensions) {
            try {
              const fHandle = await video.parentHandle.getFileHandle(`${fName}${ext}`);
              const fFile = await fHandle.getFile();
              setFanartUrl(URL.createObjectURL(fFile));
              foundFanart = true;
              break;
            } catch {
              continue;
            }
          }
          if (foundFanart) break;
        }
      } else if (video.siblingFiles) {
        // Fallback mode: read NFO, Poster, Fanart from File objects in the same directory
        const siblings = video.siblingFiles;
        const nfoFile =
          siblings[`${baseName.toLowerCase()}.nfo`] || siblings['movie.nfo'];
        if (nfoFile) {
          const text = await nfoFile.text();
          const nfoData = parseNfo(text);
          setFormData((prev) => ({
            ...prev,
            ...nfoData,
            name: nfoData.name || baseName
          }));
        }

        let foundPoster = false;
        for (const pName of posterNames) {
          for (const ext of posterExtensions) {
            const pFile = siblings[`${pName}${ext}`.toLowerCase()];
            if (pFile) {
              setPosterUrl(URL.createObjectURL(pFile));
              foundPoster = true;
              break;
            }
          }
          if (foundPoster) break;
        }

        let foundFanart = false;
        for (const fName of fanartNames) {
          for (const ext of posterExtensions) {
            const fFile = siblings[`${fName}${ext}`.toLowerCase()];
            if (fFile) {
              setFanartUrl(URL.createObjectURL(fFile));
              foundFanart = true;
              break;
            }
          }
          if (foundFanart) break;
        }
      }
    } catch (e) {
      console.error('Errore caricamento metadati esistenti:', e);
    } finally {
      setLoading(false);
    }
  };

  const handlePosterSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const file = e.target.files[0];
      const url = URL.createObjectURL(file);
      setPosterUrl(url);
    }
  };

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSearch = async () => {
    if (!formData.name) return;

    setLoading(true);
    setError(null);
    setSaveStatus(null);
    setGroundingSources([]);
    setImageVerificationNote('');
    try {
      const response = await fetch('/api/gemini/metadata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: formData.name,
          language: formData.language
        })
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Errore IA: Impossibile recuperare i metadati');
      }

      if (data) {
        let formattedActors: Actor[] = [];
        if (Array.isArray(data.actors)) {
          formattedActors = data.actors.map((act: any) => ({
            name: act.name || '',
            role: act.role || '',
            thumb: act.thumb || ''
          }));
        } else if (typeof data.actors === 'string') {
          formattedActors = data.actors
            .split(',')
            .map((a: string) => ({ name: a.trim() }));
        }

        setFormData((prev) => ({
          ...prev,
          name: data.name || prev.name,
          releaseDate: normalizeDateForInput(data.releaseDate) || prev.releaseDate,
          genre: data.genre || prev.genre,
          actors: formattedActors,
          director: data.director || prev.director,
          screenwriters: data.screenwriters || prev.screenwriters,
          tagline: data.tagline || prev.tagline,
          description: data.description || prev.description
        }));

        if (Array.isArray(data.sources)) {
          setGroundingSources(data.sources);
        }

        const missing: string[] = [];
        if (data.posterUrl && !posterUrl) {
          setPosterUrl(data.posterUrl);
        } else if (!data.posterUrl && !posterUrl) {
          missing.push('locandina');
        }
        if (data.fanartUrl && !fanartUrl) {
          setFanartUrl(data.fanartUrl);
        } else if (!data.fanartUrl && !fanartUrl) {
          missing.push('sfondo');
        }
        const notes: string[] = [];
        if (data.grounded === false) {
          notes.push(
            'Ricerca Google live non disponibile per quota della chiave attuale: metadati generati dalla conoscenza del modello.'
          );
        }
        if (missing.length > 0) {
          notes.push(
            `Nessun URL verificato trovato per ${missing.join(' e ')}. Usa l'icona di ricerca sulla cornice a sinistra e carica l'immagine dal PC.`
          );
        }
        if (notes.length > 0) {
          setImageVerificationNote(notes.join(' '));
        }
      }
    } catch (err: any) {
      console.error('Error searching metadata:', err);
      setError({
        message: err?.message || 'Errore IA: Impossibile recuperare i metadati'
      });
    } finally {
      setLoading(false);
    }
  };

  const blobToEmbeddableCoverBytes = async (blob: Blob | null): Promise<Uint8Array | null> => {
    if (!blob || blob.size === 0) return null;
    const rawBytes = new Uint8Array(await blob.arrayBuffer());
    const isJpeg =
      rawBytes.length >= 3 &&
      rawBytes[0] === 0xff &&
      rawBytes[1] === 0xd8 &&
      rawBytes[2] === 0xff;
    const isPng =
      rawBytes.length >= 8 &&
      rawBytes[0] === 0x89 &&
      rawBytes[1] === 0x50 &&
      rawBytes[2] === 0x4e &&
      rawBytes[3] === 0x47;
    if (isJpeg || isPng) {
      return rawBytes;
    }

    // Convert WebP/GIF/AVIF into standard JPEG so MP4 covr and MKV cover.jpg stay 100% compatible
    try {
      const objectUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image decode error'));
          el.src = objectUrl;
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 600;
        canvas.height = img.naturalHeight || 900;
        const ctx = canvas.getContext('2d');
        if (!ctx) return rawBytes;
        ctx.drawImage(img, 0, 0);
        const jpegBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
        );
        if (jpegBlob && jpegBlob.size > 0) {
          return new Uint8Array(await jpegBlob.arrayBuffer());
        }
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      // Fall back to original bytes if canvas conversion fails
    }
    return rawBytes;
  };

  const fetchImageBlob = async (
    url: string | null
  ): Promise<{ blob: Blob | null; failed: boolean }> => {
    if (!url) return { blob: null, failed: false };

    if (url.startsWith('blob:') || url.startsWith('data:')) {
      try {
        const response = await fetch(url);
        if (!response.ok) return { blob: null, failed: true };
        const blob = await response.blob();
        if (!blob || blob.size === 0) return { blob: null, failed: true };
        return { blob, failed: false };
      } catch (e) {
        console.error('Errore fetch immagine locale:', e);
        return { blob: null, failed: true };
      }
    }

    // Try direct fetch first, then fall back to server image proxy to bypass CORS restrictions
    try {
      const response = await fetch(url);
      if (response.ok) {
        const blob = await response.blob();
        if (blob && blob.size > 0 && blob.type.startsWith('image/')) {
          return { blob, failed: false };
        }
      }
    } catch {
      // Expected for CORS-protected hosts; try server proxy below
    }

    try {
      const proxyRes = await fetch(`/api/proxy-image?url=${encodeURIComponent(url)}`);
      if (!proxyRes.ok) return { blob: null, failed: true };
      const blob = await proxyRes.blob();
      if (!blob || blob.size === 0) return { blob: null, failed: true };
      return { blob, failed: false };
    } catch (e) {
      console.error('Errore fetch immagine via proxy:', e);
      return { blob: null, failed: true };
    }
  };

  const saveNfoAndPosterDirect = async (
    video: VideoEntry,
    data: typeof formData,
    pUrl: string | null,
    fUrl?: string | null,
    writeNfo = true
  ): Promise<{ nfoSaved: boolean; imageWarning: boolean }> => {
    const baseName = getBaseName(video.name);
    const targetDirHandle = video.parentHandle;
    const isSingleVideoInDir =
      videoFiles.filter((v) => v.relativeDir === video.relativeDir).length <= 1;

    if (writeNfo) {
      const nfoContent = buildNfoXml(data);
      const nfoHandle = await targetDirHandle.getFileHandle(`${baseName}.nfo`, {
        create: true
      });
      const nfoWritable = await nfoHandle.createWritable();
      await nfoWritable.write(nfoContent);
      await nfoWritable.close();
    }

    let imageWarning = false;

    if (pUrl) {
      const { blob, failed } = await fetchImageBlob(pUrl);
      if (blob) {
        const posterNames = isSingleVideoInDir
          ? [`${baseName}-poster.jpg`, 'poster.jpg', 'folder.jpg']
          : [`${baseName}-poster.jpg`];

        for (const pName of posterNames) {
          const posterHandle = await targetDirHandle.getFileHandle(pName, {
            create: true
          });
          const pWritable = await posterHandle.createWritable();
          await pWritable.write(blob);
          await pWritable.close();
        }
      } else if (failed) {
        imageWarning = true;
      }
    }

    if (fUrl) {
      const { blob, failed } = await fetchImageBlob(fUrl);
      if (blob) {
        const fanartNames = isSingleVideoInDir
          ? [`${baseName}-fanart.jpg`, 'fanart.jpg', 'backdrop.jpg']
          : [`${baseName}-fanart.jpg`];

        for (const fName of fanartNames) {
          const fanartHandle = await targetDirHandle.getFileHandle(fName, {
            create: true
          });
          const fWritable = await fanartHandle.createWritable();
          await fWritable.write(blob);
          await fWritable.close();
        }
      } else if (failed) {
        imageWarning = true;
      }
    }

    return { nfoSaved: writeNfo, imageWarning };
  };

  const handleSave = async () => {
    if (!selectedVideo) {
      setSaveStatus({
        type: 'error',
        message: 'Seleziona una cartella e un file video prima di salvare.'
      });
      return;
    }

    setLoading(true);
    setSaveStatus(null);

    try {
      const baseName = getBaseName(selectedVideo.name);
      const wantsEmbed = saveTarget === 'embed' || saveTarget === 'both';
      const wantsSidecar = saveTarget === 'sidecar' || saveTarget === 'both';
      const embedFormat = getSupportedEmbedFormat(selectedVideo.name);

      const posterRes = await fetchImageBlob(posterUrl);
      const fanartRes = await fetchImageBlob(fanartUrl);
      let imageWarning = posterRes.failed || fanartRes.failed;
      const posterBytes = await blobToEmbeddableCoverBytes(posterRes.blob);

      const embedPayload = {
        title: formData.name || baseName,
        type: formData.type,
        releaseDate: formData.releaseDate,
        genre: formData.genre,
        director: formData.director,
        screenwriters: formData.screenwriters,
        tagline: formData.tagline,
        description: formData.description,
        comments: formData.comments,
        contentRating: formData.contentRating,
        episodeName: formData.episodeName,
        actors: formData.actors,
        posterBytes
      };

      // Case 1: Direct Disk Write (File System Access API available)
      if (selectedVideo.parentHandle && selectedVideo.handle) {
        const hasDirPerm = await ensureWritePermission(
          dirHandle || selectedVideo.parentHandle
        );
        const hasFilePerm = await ensureWritePermission(selectedVideo.handle);
        if (!hasDirPerm || !hasFilePerm) {
          setSaveStatus({
            type: 'error',
            message:
              "Permesso di scrittura negato sulla cartella. Clicca su 'Scegli Cartella' e concedi i permessi di modifica."
          });
          return;
        }

        let embeddedOk = false;
        let unsupportedNote = '';

        if (wantsEmbed) {
          if (embedFormat) {
            const diskFile = await selectedVideo.handle.getFile();
            await embedMetadataIntoVideoFile(diskFile, selectedVideo.handle, embedPayload);
            embeddedOk = true;
          } else {
            unsupportedNote =
              ' Formato video non compatibile con tag interni (.mp4/.mkv supportati); salvati file .nfo/.jpg.';
          }
        }

        if (wantsSidecar || (wantsEmbed && !embedFormat)) {
          const sidecarRes = await saveNfoAndPosterDirect(
            selectedVideo,
            formData,
            posterUrl,
            fanartUrl,
            true
          );
          if (sidecarRes.imageWarning) imageWarning = true;
        }

        if (unsupportedNote) {
          setSaveStatus({
            type: 'warning',
            message: `File .nfo/${posterRes.blob ? 'cover' : 'metadati'} salvati nella cartella.${unsupportedNote}`
          });
        } else if (imageWarning) {
          setSaveStatus({
            type: 'warning',
            message: embeddedOk
              ? `Metadati scritti direttamente in "${selectedVideo.name}"! Un'immagine online era bloccata da CORS: per incorporarla, caricala dal PC.`
              : `File ${baseName}.nfo salvato! Un'immagine online era bloccata da CORS: caricala dal PC.`
          });
        } else {
          setSaveStatus({
            type: 'success',
            message: embeddedOk && wantsSidecar
              ? `Metadati e locandina scritti direttamente in "${selectedVideo.name}" + file .nfo/.jpg salvati!`
              : embeddedOk
              ? `Metadati e locandina scritti direttamente dentro "${selectedVideo.name}"!`
              : `Metadati (${baseName}.nfo) e immagini salvati nella cartella!`
          });
        }
        return;
      }

      // Case 2: Browser Compatibility / Fallback Mode (download tagged video file and/or NFO/ZIP)
      if (wantsEmbed && embedFormat && selectedVideo.file) {
        const res = await embedMetadataIntoVideoFile(
          selectedVideo.file,
          null,
          embedPayload
        );
        if (res.blob) {
          triggerDownload(res.blob, selectedVideo.name);
        }

        if (wantsSidecar) {
          const nfoBlob = new Blob([buildNfoXml(formData)], {
            type: 'application/xml;charset=utf-8'
          });
          triggerDownload(nfoBlob, `${baseName}.nfo`);
        }

        setSaveStatus({
          type: imageWarning ? 'warning' : 'success',
          message: imageWarning
            ? `File video "${selectedVideo.name}" scaricato con tutti i metadati scritti dentro! L'immagine online era bloccata da CORS: per includerla, caricala dal PC.`
            : `File video "${selectedVideo.name}" scaricato con metadati e locandina scritti direttamente nel file!`
        });
        return;
      }

      // Fallback sidecar (.nfo / .zip)
      const nfoContent = buildNfoXml(formData);
      if (posterRes.blob || fanartRes.blob) {
        const zip = new JSZip();
        zip.file(`${baseName}.nfo`, nfoContent);
        if (posterRes.blob) {
          zip.file(`${baseName}-poster.jpg`, posterRes.blob);
        }
        if (fanartRes.blob) {
          zip.file(`${baseName}-fanart.jpg`, fanartRes.blob);
        }
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const zipName = `${baseName}-metadata.zip`;
        triggerDownload(zipBlob, zipName);

        setSaveStatus({
          type: imageWarning || (wantsEmbed && !embedFormat) ? 'warning' : 'success',
          message:
            wantsEmbed && !embedFormat
              ? `Formato non supportato per tag interni (.mp4/.mkv supportati). Scaricato "${zipName}" con .nfo e immagini.`
              : imageWarning
              ? `Pacchetto "${zipName}" scaricato con .nfo! Un'immagine online era bloccata da CORS.`
              : `Pacchetto "${zipName}" scaricato! Estrai i file nella cartella di "${selectedVideo.name}".`
        });
      } else {
        const nfoBlob = new Blob([nfoContent], {
          type: 'application/xml;charset=utf-8'
        });
        const nfoFilename = `${baseName}.nfo`;
        triggerDownload(nfoBlob, nfoFilename);

        setSaveStatus({
          type: imageWarning || (wantsEmbed && !embedFormat) ? 'warning' : 'success',
          message:
            wantsEmbed && !embedFormat
              ? `Formato non supportato per tag interni (.mp4/.mkv supportati). Scaricato "${nfoFilename}".`
              : `File "${nfoFilename}" scaricato! Copialo nella cartella di "${selectedVideo.name}".`
        });
      }
    } catch (err: any) {
      console.error('Errore salvataggio:', err);
      setSaveStatus({
        type: 'error',
        message: err?.message
          ? `Errore salvataggio: ${err.message}`
          : 'Errore durante il salvataggio. Assicurati di aver concesso i permessi alla cartella.'
      });
    } finally {
      setLoading(false);
    }
  };

  const executeBulkGenerate = async () => {
    setShowBatchConfirm(false);
    if (videoFiles.length === 0) {
      setSaveStatus({ type: 'error', message: 'Nessun file video caricato.' });
      return;
    }

    const isDirectMode = Boolean(videoFiles[0]?.parentHandle);
    const wantsEmbed = bulkMode === 'embed' || bulkMode === 'embed_all';
    const wantsNfo = bulkMode === 'embed_all' || bulkMode === 'all' || bulkMode === 'nfo';
    const wantsImages = bulkMode === 'embed_all' || bulkMode === 'all' || bulkMode === 'images';

    if (!isDirectMode && wantsEmbed) {
      setSaveStatus({
        type: 'warning',
        message:
          'La scrittura in blocco dentro i file video richiede l\'accesso diretto alla cartella (apri in una nuova scheda con Chrome/Edge). In questa modalità usa "Solo Metadati/Immagini" o salva i singoli video.'
      });
      return;
    }

    if (isDirectMode && dirHandle) {
      const hasPerm = await ensureWritePermission(dirHandle);
      if (!hasPerm) {
        setSaveStatus({
          type: 'error',
          message:
            "Permesso di scrittura negato. Clicca su 'Scegli Cartella' e concedi i permessi di modifica."
        });
        return;
      }
    }

    setBulkLoading(true);
    setSaveStatus(null);
    setBulkProgress({ current: 0, total: videoFiles.length, lastFile: '' });

    const batchZip = isDirectMode ? null : new JSZip();
    let processedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;

    try {
      for (let i = 0; i < videoFiles.length; i++) {
        const video = videoFiles[i];
        setBulkProgress({ current: i + 1, total: videoFiles.length, lastFile: video.name });

        try {
          const baseName = getBaseName(video.name);

          let needsNfo = wantsNfo;
          if (needsNfo && !overwriteNfo) {
            if (video.parentHandle) {
              try {
                await video.parentHandle.getFileHandle(`${baseName}.nfo`);
                needsNfo = false;
              } catch {
                // doesn't exist
              }
            } else if (video.siblingFiles) {
              if (video.siblingFiles[`${baseName.toLowerCase()}.nfo`]) {
                needsNfo = false;
              }
            }
          }

          let needsImages = wantsImages;
          if (needsImages && !overwriteImages) {
            if (video.parentHandle) {
              try {
                await video.parentHandle.getFileHandle(`${baseName}-poster.jpg`);
                await video.parentHandle.getFileHandle(`${baseName}-fanart.jpg`);
                needsImages = false;
              } catch {
                // at least one missing
              }
            } else if (video.siblingFiles) {
              const hasPoster = Boolean(
                video.siblingFiles[`${baseName.toLowerCase()}-poster.jpg`]
              );
              const hasFanart = Boolean(
                video.siblingFiles[`${baseName.toLowerCase()}-fanart.jpg`]
              );
              if (hasPoster && hasFanart) {
                needsImages = false;
              }
            }
          }

          const canEmbedThisVideo = wantsEmbed && Boolean(getSupportedEmbedFormat(video.name));

          if (!needsNfo && !needsImages && !canEmbedThisVideo) {
            skippedCount++;
            continue;
          }

          const response = await fetch('/api/gemini/metadata', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: baseName,
              language: formData.language
            })
          });

          const data = await response.json();
          if (!response.ok) {
            throw new Error(data?.error || 'Errore IA');
          }

          if (data) {
            let formattedActors: Actor[] = [];
            if (Array.isArray(data.actors)) {
              formattedActors = data.actors.map((act: any) => ({
                name: act.name || '',
                role: act.role || '',
                thumb: act.thumb || ''
              }));
            } else if (typeof data.actors === 'string') {
              formattedActors = data.actors
                .split(',')
                .map((a: string) => ({ name: a.trim() }));
            }

            const finalMetadata = {
              ...formData,
              name: data.name || baseName,
              releaseDate: normalizeDateForInput(data.releaseDate) || '',
              genre: data.genre || '',
              actors: formattedActors,
              director: data.director || '',
              screenwriters: data.screenwriters || '',
              tagline: data.tagline || '',
              description: data.description || '',
              contentRating: 'No Rating',
              comments: ''
            };

            if (video.parentHandle && video.handle) {
              if (canEmbedThisVideo) {
                const pRes = data.posterUrl ? await fetchImageBlob(data.posterUrl) : { blob: null, failed: false };
                const posterBytes = await blobToEmbeddableCoverBytes(pRes.blob);
                const diskFile = await video.handle.getFile();
                await embedMetadataIntoVideoFile(diskFile, video.handle, {
                  title: finalMetadata.name,
                  type: finalMetadata.type,
                  releaseDate: finalMetadata.releaseDate,
                  genre: finalMetadata.genre,
                  director: finalMetadata.director,
                  screenwriters: finalMetadata.screenwriters,
                  tagline: finalMetadata.tagline,
                  description: finalMetadata.description,
                  comments: finalMetadata.comments,
                  contentRating: finalMetadata.contentRating,
                  episodeName: finalMetadata.episodeName,
                  actors: finalMetadata.actors,
                  posterBytes
                });
              }

              if (needsNfo || needsImages) {
                await saveNfoAndPosterDirect(
                  video,
                  finalMetadata,
                  needsImages ? data.posterUrl || null : null,
                  needsImages ? data.fanartUrl || null : null,
                  needsNfo
                );
              }
            } else if (batchZip) {
              const prefix = video.relativeDir ? `${video.relativeDir}/` : '';
              if (needsNfo) {
                batchZip.file(`${prefix}${baseName}.nfo`, buildNfoXml(finalMetadata));
              }
              if (needsImages) {
                if (data.posterUrl) {
                  const pRes = await fetchImageBlob(data.posterUrl);
                  if (pRes.blob) {
                    batchZip.file(`${prefix}${baseName}-poster.jpg`, pRes.blob);
                  }
                }
                if (data.fanartUrl) {
                  const fRes = await fetchImageBlob(data.fanartUrl);
                  if (fRes.blob) {
                    batchZip.file(`${prefix}${baseName}-fanart.jpg`, fRes.blob);
                  }
                }
              }
            }

            processedCount++;
          }

          await new Promise((resolve) => setTimeout(resolve, 600));
        } catch (err) {
          console.error(`Errore bulk per ${video.name}:`, err);
          errorCount++;
        }
      }

      if (batchZip && processedCount > 0) {
        const zipBlob = await batchZip.generateAsync({ type: 'blob' });
        triggerDownload(zipBlob, 'metadata_batch.zip');
        setSaveStatus({
          type: 'success',
          message: `Batch completato! ${processedCount} file elaborati (${skippedCount} saltati). Scaricato "metadata_batch.zip": estrailo nella tua cartella film.`
        });
      } else if (isDirectMode) {
        setSaveStatus({
          type: errorCount > 0 && processedCount === 0 ? 'error' : 'success',
          message: `Batch completato! Elaborati: ${processedCount}, Saltati: ${skippedCount}${errorCount > 0 ? `, Errori: ${errorCount}` : ''}.`
        });
      } else {
        setSaveStatus({
          type: 'warning',
          message: `Batch terminato: nessun nuovo file da generare (${skippedCount} già esistenti).`
        });
      }
    } catch (err) {
      console.error('Errore generale Bulk:', err);
      setSaveStatus({
        type: 'error',
        message: 'Si è verificato un errore durante la generazione batch.'
      });
    } finally {
      setBulkLoading(false);
    }
  };

  const isDirectSaveActive = Boolean(selectedVideo?.parentHandle);

  return (
    <div className="h-screen bg-neutral-950 text-neutral-300 font-sans p-2 md:p-4 flex flex-col overflow-hidden">
      {isIframe && (
        <div className="mb-3 bg-gradient-to-r from-indigo-600/20 to-purple-600/20 border border-indigo-500/50 text-white p-3 rounded-xl shadow-2xl backdrop-blur-sm flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-500 rounded-xl shadow-lg shadow-indigo-500/40">
              <ShieldAlert className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-sm font-bold">Salvataggio Diretto su Disco</h3>
              <p className="text-xs text-neutral-300">
                Nell&apos;anteprima puoi comunque scegliere una cartella e scaricare i file .nfo/.zip. Per scrivere direttamente su disco, apri in una nuova scheda.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => window.open(window.location.href, '_blank')}
            className="w-full md:w-auto px-5 py-1.5 bg-white text-indigo-600 hover:bg-neutral-100 rounded-lg font-bold text-xs transition-all shadow-xl shrink-0"
          >
            APRI IN NUOVA SCHEDA
          </button>
        </div>
      )}

      {/* Top Bar */}
      <div className="flex-none flex items-center justify-between mb-2 pb-2 border-b border-neutral-800">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={onBack}
            className="p-1.5 hover:bg-neutral-800 rounded-lg text-neutral-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="w-10 h-10 flex items-center justify-center">
            <Logo className="w-full h-full drop-shadow-[0_0_12px_rgba(255,0,128,0.25)]" />
          </div>
          <div className="flex flex-col">
            <h1 className="text-lg font-bold text-white leading-none">
              Modifica Metadati
            </h1>
            <p className="text-[9px] font-medium text-neutral-500 uppercase tracking-widest leading-none mt-1">
              Progettato e sviluppato da Fiore Luongo
            </p>
          </div>
          <input
            type="file"
            // @ts-ignore
            webkitdirectory="true"
            directory="true"
            multiple
            className="hidden"
            ref={fileInputRef}
            onChange={handleManualMetadataSelection}
          />
        </div>
        <button
          type="button"
          onClick={onBack}
          className="p-1.5 hover:bg-neutral-800 rounded-lg text-neutral-400 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Main Content Grid */}
      <div className="flex-1 min-h-0 w-full max-w-[1600px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Column - Images & Quick Info */}
        <div className="lg:col-span-3 flex flex-col gap-3 min-h-0">
          {/* Segments switch */}
          <div className="flex-none flex bg-neutral-900 p-1 rounded-lg border border-neutral-800">
            <button
              type="button"
              onClick={() => setActiveTab('poster')}
              className={`flex-1 py-1 text-xs font-bold rounded-md transition-all ${
                activeTab === 'poster'
                  ? 'bg-purple-600 text-white shadow-md'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              Locandina (Poster)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('fanart')}
              className={`flex-1 py-1 text-xs font-bold rounded-md transition-all ${
                activeTab === 'fanart'
                  ? 'bg-purple-600 text-white shadow-md'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              Sfondo (Fanart)
            </button>
          </div>

          {/* Active Image Box */}
          <div className="flex-1 min-h-0 relative bg-neutral-900 rounded-xl border border-neutral-800 overflow-hidden group flex items-center justify-center">
            {activeTab === 'poster' ? (
              posterUrl ? (
                <img
                  src={posterUrl}
                  alt="Locandina"
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="flex flex-col items-center text-neutral-600">
                  <ImageIcon className="w-16 h-16 mb-2 opacity-50" />
                  <span className="text-sm font-medium">Nessuna Locandina</span>
                </div>
              )
            ) : fanartUrl ? (
              <img
                src={fanartUrl}
                alt="Sfondo Fanart"
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="flex flex-col items-center text-neutral-600">
                <ImageIcon className="w-16 h-16 mb-2 opacity-50" />
                <span className="text-sm font-medium">Nessuno Sfondo</span>
              </div>
            )}

            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() =>
                  activeTab === 'poster'
                    ? posterInputRef.current?.click()
                    : fanartInputRef.current?.click()
                }
                className="bg-purple-600 hover:bg-purple-500 text-white p-3 rounded-full shadow-lg transform translate-y-4 group-hover:translate-y-0 transition-all"
                title={
                  activeTab === 'poster'
                    ? 'Carica locandina dal PC'
                    : 'Carica sfondo dal PC'
                }
              >
                <Upload className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!formData.name) {
                    setSaveStatus({
                      type: 'error',
                      message: 'Inserisci prima il nome del film!'
                    });
                    return;
                  }
                  const query = encodeURIComponent(
                    `${formData.name} ${
                      formData.releaseDate ? formData.releaseDate.substring(0, 4) : ''
                    } movie ${
                      activeTab === 'poster'
                        ? 'poster high resolution'
                        : 'fanart wallpaper backdrop'
                    }`
                  );
                  window.open(
                    `https://www.google.com/search?tbm=isch&q=${query}`,
                    '_blank'
                  );
                }}
                className="bg-blue-600 hover:bg-blue-500 text-white p-3 rounded-full shadow-lg transform translate-y-4 group-hover:translate-y-0 transition-all delay-75"
                title={
                  activeTab === 'poster'
                    ? 'Cerca locandina sul Web'
                    : 'Cerca sfondo sul Web'
                }
              >
                <Search className="w-5 h-5" />
              </button>
            </div>
            <input
              type="file"
              ref={posterInputRef}
              onChange={handlePosterSelect}
              accept="image/*"
              className="hidden"
            />
            <input
              type="file"
              ref={fanartInputRef}
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  const file = e.target.files[0];
                  const url = URL.createObjectURL(file);
                  setFanartUrl(url);
                }
              }}
              accept="image/*"
              className="hidden"
            />
          </div>

          <p className="flex-none text-[10px] text-neutral-500 text-center px-2">
            Usa <Search className="w-3 h-3 inline" /> per cercare su Google, salva sul PC e carica con <Upload className="w-3 h-3 inline" />.
          </p>

          {/* Quick Info Fields */}
          <div className="flex-none space-y-3 bg-neutral-900 p-4 rounded-xl border border-neutral-700 shadow-lg">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-purple-600/20 rounded-lg">
                <Info className="w-5 h-5 text-purple-400" />
              </div>
              <p className="text-sm text-white font-bold leading-relaxed">
                L&apos;app scrive i metadati e la locandina <span className="text-purple-400">direttamente nel file del film</span> (.mp4, .m4v, .mov, .mkv) e può anche salvare <span className="text-purple-400">.nfo</span> e <span className="text-purple-400">.jpg</span>.
              </p>
            </div>
            <div className="h-px bg-neutral-800 w-full" />
            <div className="flex items-center gap-2">
              <label className="w-1/3 text-xs text-right text-neutral-400">Uscita:</label>
              <input
                type="date"
                name="releaseDate"
                value={formData.releaseDate}
                onChange={handleInputChange}
                className="w-2/3 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="w-1/3 text-xs text-right text-neutral-400">Genere:</label>
              <input
                type="text"
                name="genre"
                value={formData.genre}
                onChange={handleInputChange}
                className="w-2/3 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none"
                placeholder="Azione..."
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="w-1/3 text-xs text-right text-neutral-400">Classif.:</label>
              <select
                name="contentRating"
                value={formData.contentRating}
                onChange={handleInputChange}
                className="w-2/3 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none"
              >
                <option value="No Rating">Nessuna</option>
                <option value="G">G</option>
                <option value="PG">PG</option>
                <option value="PG-13">PG-13</option>
                <option value="R">R</option>
                <option value="NC-17">NC-17</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <label className="w-1/3 text-xs text-right text-neutral-400">Qualità:</label>
              <select
                name="definition"
                value={formData.definition}
                onChange={handleInputChange}
                className="w-2/3 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none"
              >
                <option>SD</option>
                <option>HD</option>
                <option>FHD (1080p)</option>
                <option>4K (UHD)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Right Column - Detailed Metadata */}
        <div className="lg:col-span-9 flex flex-col gap-3 min-h-0 font-sans">
          {/* File Selection & Search */}
          <div className="flex-none bg-neutral-900/50 p-3 rounded-xl border border-neutral-800/50 space-y-2">
            {error && (
              <div
                className={`${
                  isSecurityError
                    ? 'bg-purple-600/20 border-purple-500/50'
                    : 'bg-red-500/10 border-red-500/50'
                } border text-white p-3 rounded-xl flex flex-col gap-2 shadow-xl`}
              >
                <div className="flex items-center gap-3">
                  <AlertCircle
                    className={`w-5 h-5 shrink-0 ${
                      isSecurityError ? 'text-purple-400' : 'text-red-400'
                    }`}
                  />
                  <p className={isSecurityError ? 'text-sm font-bold' : 'text-xs'}>
                    {error.message}
                  </p>
                </div>

                {isSecurityError && (
                  <button
                    type="button"
                    onClick={() => window.open(window.location.href, '_blank')}
                    className="w-full py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg font-bold text-xs transition-all shadow-lg shadow-purple-500/20"
                  >
                    SBLOCCA ORA (Apri in Nuova Scheda)
                  </button>
                )}
              </div>
            )}

            {/* Folder & Save Mode Bar */}
            <div className="flex items-center gap-3">
              <label className="w-20 text-xs text-right text-neutral-400 shrink-0">
                Cartella:
              </label>
              <div className="flex-1 flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[200px] bg-neutral-950 border border-neutral-800 rounded-md px-2.5 py-1.5 text-xs flex items-center justify-between gap-2">
                  <span className="truncate text-neutral-300 font-medium">
                    {selectedFolderName
                      ? `${selectedFolderName} (${videoFiles.length} file)`
                      : 'Nessuna cartella selezionata'}
                  </span>
                  {selectedVideo && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                        isDirectSaveActive
                          ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      }`}
                    >
                      {isDirectSaveActive ? (
                        <>
                          <HardDrive className="w-3 h-3" />
                          Scrittura Diretta
                        </>
                      ) : (
                        <>
                          <Download className="w-3 h-3" />
                          Salva via Download/ZIP
                        </>
                      )}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleFolderSelect}
                  className={`px-3 py-1.5 rounded-md transition-colors flex items-center gap-2 text-xs font-medium shrink-0 ${
                    !selectedFolderName
                      ? 'bg-purple-600 hover:bg-purple-500 text-white shadow-md shadow-purple-600/20'
                      : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200'
                  }`}
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>{selectedFolderName ? 'Cambia Cartella' : 'Scegli Cartella'}</span>
                </button>
              </div>
            </div>

            {selectedVideo && !isDirectSaveActive && (
              <div className="pl-[5.75rem]">
                <p className="text-[11px] text-amber-300/80">
                  Modalità Download attiva: cliccando <strong>Salva Metadati</strong> verrà scaricato il file video aggiornato con i metadati (e/o <code>.nfo</code>/<code>.zip</code>). Per sovrascrivere direttamente i file nella cartella senza riscaricarli, apri l&apos;app in una nuova scheda con Chrome o Edge.
                </p>
              </div>
            )}

            {/* Batch Control Center */}
            {videoFiles.length > 0 && (
              <div className="bg-neutral-950/60 border border-neutral-800 p-3 rounded-xl space-y-3 shadow-md ml-[5.5rem]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-purple-400 animate-pulse" />
                    <span className="text-xs font-bold text-neutral-200">
                      Elaborazione in Blocco (Batch)
                    </span>
                  </div>
                  <span className="text-[10px] bg-neutral-800 text-neutral-400 px-2 py-0.5 rounded-full font-mono font-bold">
                    {videoFiles.length} File rilevati
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 border-t border-b border-neutral-800/60 py-2.5">
                  <div>
                    <label className="block text-[10px] text-neutral-500 mb-1">
                      Crea/Salva:
                    </label>
                    <select
                      value={bulkMode}
                      onChange={(e: any) => setBulkMode(e.target.value)}
                      className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-2 py-1 text-xs focus:ring-1 focus:ring-purple-500 outline-none text-neutral-200"
                    >
                      <option value="embed_all">Nel File Video + NFO + Img</option>
                      <option value="embed">Solo dentro il File Video (.mp4/.mkv)</option>
                      <option value="all">Solo Esterni (NFO + Poster + Fanart)</option>
                      <option value="nfo">Solo Metadati (.nfo)</option>
                      <option value="images">Solo Immagini (Poster/Fanart)</option>
                    </select>
                  </div>

                  <div className="flex flex-col justify-end pb-1 pl-2">
                    <label className="flex items-center gap-2 text-xs text-neutral-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={overwriteNfo}
                        onChange={(e) => setOverwriteNfo(e.target.checked)}
                        className="rounded border-neutral-800 bg-neutral-950 text-purple-600 focus:ring-purple-500"
                      />
                      <span>Sovrascrivi .nfo</span>
                    </label>
                  </div>

                  <div className="flex flex-col justify-end pb-1 pl-2">
                    <label className="flex items-center gap-2 text-xs text-neutral-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={overwriteImages}
                        onChange={(e) => setOverwriteImages(e.target.checked)}
                        className="rounded border-neutral-800 bg-neutral-950 text-purple-600 focus:ring-purple-500"
                      />
                      <span>Sovrascrivi Img</span>
                    </label>
                  </div>
                </div>

                {!showBatchConfirm ? (
                  <button
                    type="button"
                    onClick={() => setShowBatchConfirm(true)}
                    disabled={bulkLoading || loading}
                    className="w-full py-2 bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-600 hover:to-indigo-600 disabled:from-neutral-800 disabled:to-neutral-800 disabled:text-neutral-500 text-white rounded-lg transition-all flex items-center justify-center gap-2 font-bold text-xs shadow-lg shadow-purple-900/20"
                  >
                    {bulkLoading ? (
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    {bulkLoading
                      ? 'Scrittura in Blocco in Corso...'
                      : `Esegui Batch su ${videoFiles.length} file`}
                  </button>
                ) : (
                  <div className="p-2.5 bg-purple-950/40 border border-purple-500/40 rounded-lg flex flex-col sm:flex-row items-center justify-between gap-2">
                    <p className="text-[11px] text-neutral-200">
                      Avviare il batch su <strong>{videoFiles.length}</strong> file? (
                      {isDirectSaveActive
                        ? 'Scrittura diretta nella cartella'
                        : 'Download finale in ZIP'}
                      )
                    </p>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowBatchConfirm(false)}
                        className="px-3 py-1 rounded-md border border-neutral-700 text-neutral-300 hover:bg-neutral-800 text-xs"
                      >
                        Annulla
                      </button>
                      <button
                        type="button"
                        onClick={executeBulkGenerate}
                        className="px-3 py-1 rounded-md bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs"
                      >
                        Conferma
                      </button>
                    </div>
                  </div>
                )}

                {bulkLoading && (
                  <div className="space-y-1.5 pt-1">
                    <div className="h-1.5 w-full bg-neutral-950 rounded-full overflow-hidden">
                      <motion.div
                        className="h-full bg-gradient-to-r from-purple-500 to-indigo-500"
                        initial={{ width: 0 }}
                        animate={{
                          width: `${
                            bulkProgress.total > 0
                              ? (bulkProgress.current / bulkProgress.total) * 100
                              : 0
                          }%`
                        }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px] text-neutral-400">
                      <span className="truncate max-w-[70%]">
                        File: {bulkProgress.lastFile}
                      </span>
                      <span className="font-mono font-bold whitespace-nowrap">
                        {bulkProgress.current} / {bulkProgress.total}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {videoFiles.length > 0 && (
              <div className="flex items-center gap-3">
                <label className="w-20 text-xs text-right text-neutral-400 shrink-0">
                  Video:
                </label>
                <select
                  className="flex-1 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none text-white font-medium"
                  value={selectedVideo?.path || ''}
                  onChange={(e) => {
                    const video = videoFiles.find((v) => v.path === e.target.value);
                    if (video) handleVideoSelect(video);
                  }}
                >
                  {videoFiles.map((v) => (
                    <option key={v.path} value={v.path}>
                      {v.path}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-3">
              <label className="w-20 text-xs text-right text-neutral-400 shrink-0">
                Tipo:
              </label>
              <select
                name="type"
                value={formData.type}
                onChange={handleInputChange}
                className="w-32 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none"
              >
                <option value="Movies">Film</option>
                <option value="TV Shows">Serie TV</option>
              </select>
            </div>

            <div className="flex items-center gap-3">
              <label className="w-20 text-xs text-right text-neutral-400 shrink-0">
                Titolo:
              </label>
              <input
                type="text"
                name="name"
                value={formData.name}
                onChange={handleInputChange}
                className="flex-1 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none text-white font-bold"
              />
              <label className="text-xs text-neutral-400">Lingua:</label>
              <select
                name="language"
                value={formData.language}
                onChange={handleInputChange}
                className="w-24 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none"
              >
                <option value="Italiano">Italiano</option>
                <option value="English">Inglese</option>
              </select>
            </div>

            <div className="flex flex-col gap-2 pl-[5.75rem]">
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={handleSearch}
                  disabled={loading || !formData.name}
                  className="flex items-center gap-2 px-4 py-1.5 bg-purple-600/20 text-purple-400 border border-purple-500/30 rounded-full hover:bg-purple-600/30 transition-colors disabled:opacity-50 text-xs font-bold"
                >
                  {loading ? (
                    <div className="w-3 h-3 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Search className="w-3 h-3" />
                  )}
                  {loading ? 'Ricerca web in corso...' : 'Cerca Metadati con IA'}
                </button>
                {groundingSources.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-neutral-400">
                    <span>Fonti:</span>
                    {groundingSources.map((src, idx) => (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-0.5 rounded bg-neutral-950 border border-neutral-800 text-blue-400 hover:text-blue-300 hover:border-blue-500/40 truncate max-w-[160px] transition-colors"
                        title={src.title || src.url}
                      >
                        {src.title || `Fonte ${idx + 1}`}
                      </a>
                    ))}
                  </div>
                )}
              </div>
              {imageVerificationNote && (
                <p className="text-[11px] text-amber-300/90">{imageVerificationNote}</p>
              )}
            </div>
          </div>

          {/* Detailed Fields */}
          <div className="flex-1 min-h-0 bg-neutral-900/50 p-3 rounded-xl border border-neutral-800/50 flex flex-col gap-2.5 overflow-y-auto">
            {formData.type === 'TV Shows' && (
              <div className="flex items-center gap-3">
                <label className="w-20 text-xs text-right text-neutral-400">
                  Episodio:
                </label>
                <input
                  type="text"
                  name="episodeName"
                  value={formData.episodeName}
                  onChange={handleInputChange}
                  className="flex-1 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none"
                />
              </div>
            )}

            {/* Cast Tracciato */}
            <div className="flex flex-col gap-2 bg-neutral-950/60 p-3 rounded-xl border border-neutral-800">
              <div className="flex items-center justify-between border-b border-neutral-800/80 pb-2">
                <span className="text-xs font-bold text-neutral-300">
                  Tracciamento Cast (Attori, Ruoli, Miniatura)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const newActor: Actor = {
                      name: 'Nuovo Attore',
                      role: 'Ruolo',
                      thumb: ''
                    };
                    setFormData((prev) => ({
                      ...prev,
                      actors: [...(prev.actors || []), newActor]
                    }));
                  }}
                  className="px-2.5 py-1 bg-purple-600/20 text-purple-400 hover:bg-purple-600/30 border border-purple-500/30 rounded-md text-[10px] font-bold transition-all flex items-center gap-1.5"
                >
                  + Aggiungi Attore
                </button>
              </div>

              {!formData.actors || formData.actors.length === 0 ? (
                <p className="text-neutral-500 text-[10px] italic py-2">
                  Nessun attore inserito. Cerca con IA o clicca su &quot;+ Aggiungi Attore&quot;.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5 max-h-[160px] overflow-y-auto pr-1">
                  {formData.actors.map((actor, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 p-1.5 bg-neutral-950 rounded-lg border border-neutral-800/80 group relative"
                    >
                      <div className="w-8 h-8 rounded-full bg-neutral-900 border border-neutral-800 shrink-0 overflow-hidden flex items-center justify-center">
                        {actor.thumb ? (
                          <img
                            src={actor.thumb}
                            alt={actor.name}
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <span className="text-[10px] text-neutral-600 font-bold">
                            A
                          </span>
                        )}
                      </div>

                      <div className="flex-1 space-y-0.5 min-w-0">
                        <input
                          type="text"
                          value={actor.name}
                          onChange={(e) => {
                            const updated = [...formData.actors];
                            updated[idx] = { ...updated[idx], name: e.target.value };
                            setFormData((prev) => ({ ...prev, actors: updated }));
                          }}
                          placeholder="Nome Attore"
                          className="w-full bg-transparent border-b border-transparent focus:border-purple-500 outline-none text-[10px] font-bold text-white py-0 leading-none"
                        />
                        <input
                          type="text"
                          value={actor.role || ''}
                          onChange={(e) => {
                            const updated = [...formData.actors];
                            updated[idx] = { ...updated[idx], role: e.target.value };
                            setFormData((prev) => ({ ...prev, actors: updated }));
                          }}
                          placeholder="Ruolo"
                          className="w-full bg-transparent border-b border-transparent focus:border-purple-500 outline-none text-[9px] text-neutral-400 py-0 leading-none"
                        />
                        <input
                          type="text"
                          value={actor.thumb || ''}
                          onChange={(e) => {
                            const updated = [...formData.actors];
                            updated[idx] = { ...updated[idx], thumb: e.target.value };
                            setFormData((prev) => ({ ...prev, actors: updated }));
                          }}
                          placeholder="Miniatura (HTTPS URL)"
                          className="w-full bg-transparent border-b border-transparent focus:border-purple-500 outline-none text-[8px] text-neutral-500 py-0 truncate font-mono leading-none"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const updated = [...formData.actors];
                          updated.splice(idx, 1);
                          setFormData((prev) => ({ ...prev, actors: updated }));
                        }}
                        className="p-1 hover:bg-red-500/10 hover:text-red-400 rounded transition-colors text-neutral-600 opacity-0 group-hover:opacity-100 absolute top-0.5 right-0.5"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-3">
              <label className="w-20 text-xs text-right text-neutral-400">Regia:</label>
              <input
                type="text"
                name="director"
                value={formData.director}
                onChange={handleInputChange}
                className="flex-1 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none"
              />
            </div>

            <div className="flex items-center gap-3">
              <label className="w-20 text-xs text-right text-neutral-400">Scenegg.:</label>
              <input
                type="text"
                name="screenwriters"
                value={formData.screenwriters}
                onChange={handleInputChange}
                className="flex-1 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none"
              />
            </div>

            <div className="flex items-center gap-3">
              <label className="w-20 text-xs text-right text-neutral-400">Slogan:</label>
              <input
                type="text"
                name="tagline"
                value={formData.tagline}
                onChange={handleInputChange}
                className="flex-1 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none font-medium text-neutral-200"
              />
            </div>

            <div className="flex items-start gap-3">
              <label className="w-20 text-xs text-right text-neutral-400 pt-1">
                Trama:
              </label>
              <textarea
                name="description"
                value={formData.description}
                onChange={handleInputChange}
                rows={3}
                className="flex-1 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none resize-none leading-relaxed text-neutral-300"
              />
            </div>

            <div className="flex items-start gap-3">
              <label className="w-20 text-xs text-right text-neutral-400 pt-1">
                Note:
              </label>
              <textarea
                name="comments"
                value={formData.comments}
                onChange={handleInputChange}
                rows={1}
                className="flex-1 bg-neutral-950 border border-neutral-800 rounded-md px-2 py-1 text-xs focus:border-purple-500 outline-none resize-none"
              />
            </div>

            <div className="mt-2 p-4 bg-neutral-900 border border-neutral-700 rounded-xl shadow-inner">
              <h4 className="text-sm font-black text-white uppercase tracking-widest mb-2 flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-purple-400" /> SCRITTURA DIRETTA NEL FILE VIDEO
              </h4>
              <p className="text-xs text-neutral-300 leading-relaxed">
                Selezionando <strong>Scrivi nel File Video</strong> o <strong>Nel File Video + .nfo/.jpg</strong> in basso, l&apos;app scrive titolo, data, genere, regia, sceneggiatori, cast, descrizione, tagline e copertina direttamente dentro i file <code>.mp4</code>, <code>.m4v</code>, <code>.mov</code>, <code>.mkv</code> e <code>.webm</code>.
              </p>
            </div>
          </div>

          <div className="flex-none flex items-center justify-between gap-3 pt-1">
            <div className="flex-1 min-w-0">
              <AnimatePresence>
                {saveStatus && (
                  <motion.div
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium ${
                      saveStatus.type === 'success'
                        ? 'bg-green-500/10 text-green-400 border border-green-500/20'
                        : saveStatus.type === 'warning'
                        ? 'bg-amber-500/10 text-amber-300 border border-amber-500/20'
                        : 'bg-red-500/10 text-red-400 border border-red-500/20'
                    }`}
                  >
                    {saveStatus.type === 'success' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">{saveStatus.message}</span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <select
                value={saveTarget}
                onChange={(e) => setSaveTarget(e.target.value as 'both' | 'embed' | 'sidecar')}
                className="bg-neutral-900 border border-neutral-700 rounded-full px-3 py-1.5 text-xs text-neutral-200 focus:border-purple-500 outline-none"
                title="Modalità di salvataggio metadati"
              >
                <option value="embed">Scrivi nel File Video</option>
                <option value="both">Nel File Video + .nfo/.jpg</option>
                <option value="sidecar">Solo .nfo + .jpg</option>
              </select>
              <button
                type="button"
                onClick={onBack}
                className="px-4 py-1.5 rounded-full border border-neutral-700 text-neutral-300 hover:bg-neutral-800 transition-colors text-xs font-medium"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={!selectedVideo || loading || bulkLoading}
                className="px-6 py-1.5 rounded-full bg-purple-600 hover:bg-purple-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-white transition-colors text-xs font-medium shadow-[0_0_15px_rgba(147,51,234,0.3)] flex items-center gap-2"
              >
                <Save className="w-3 h-3" />
                Salva Metadati
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
