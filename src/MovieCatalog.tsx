import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
  FolderOpen,
  Search,
  Star,
  Clock,
  Library,
  Film,
  X,
  FileEdit
} from 'lucide-react';
import { Logo } from './components/Logo';
import type { SharedLibrary, PendingEditTarget } from './lib/sharedLibrary';

declare global {
  interface Window {
    showDirectoryPicker(options?: any): Promise<any>;
  }
}

interface Actor {
  name: string;
  role?: string;
  thumb?: string;
}

interface Movie {
  id: string;
  title: string;
  originalTitle?: string;
  year?: string;
  plot?: string;
  genre?: string;
  director?: string;
  posterUrl?: string;
  fanartUrl?: string;
  actors?: Actor[];
  tagline?: string;
  contentRating?: string;
  screenwriters?: string;
  videoFileHandle: any;
  videoFileName: string;
  lastModified: number;
}

interface MovieCatalogProps {
  onBack: () => void;
  sharedLibrary: SharedLibrary | null;
  onLibraryChange: (lib: SharedLibrary) => void;
  onEditMovie: (target: PendingEditTarget) => void;
}

const VIDEO_EXTENSIONS = [
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v',
  '.ts', '.m2ts', '.vob', '.3gp', '.mpg', '.mpeg', '.divx', '.xvid', '.asf', '.rmvb',
  '.iso', '.m2t', '.m1v', '.m2v', '.mp2', '.mpeg4', '.div', '.ogm', '.ogv', '.qt',
  '.rm', '.m4p', '.m4b', '.m4r', '.f4v', '.f4p', '.f4a', '.f4b',
  '.3g2', '.mod', '.tod', '.vro', '.dvr-ms', '.amv', '.mjp', '.mjpeg'
];

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];

const DIRTY_PATTERN = /(1080p|720p|2160p|4k|bluray|bdrip|brrip|dvdrip|web-dl|webrip|x264|h264|hevc|x265|ita|eng|dts|ac3|aac|multisub|remux|xvid|divx|h265|h.264|h.265|10bit|hdr|dovi|vision|atvp|amzn|netflix|nf|dnp|dsnp|cyber|iamable|juggs|rarbg|ettv|tpx|tgx|psa|qxr|yify|yts|evans|galaxy|mkv|mp4|avi)/i;

const ALL_GENRES = 'Tutti';

export default function MovieCatalog({
  onBack,
  sharedLibrary,
  onLibraryChange,
  onEditMovie
}: MovieCatalogProps) {
  const [movies, setMovies] = useState<Movie[]>([]);
  const [recentMovies, setRecentMovies] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isIframe, setIsIframe] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
  const [selectedGenre, setSelectedGenre] = useState<string>(ALL_GENRES);
  const [sortBy, setSortBy] = useState<'title' | 'year' | 'date_added'>('title');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [folderName, setFolderName] = useState<string>(sharedLibrary?.folderName || '');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadedFromSharedRef = useRef(false);
  const objectUrlsRef = useRef<string[]>([]);

  const trackObjectUrl = (url: string) => {
    objectUrlsRef.current.push(url);
    return url;
  };

  const revokeAllObjectUrls = () => {
    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    objectUrlsRef.current = [];
  };

  useEffect(() => {
    setIsIframe(window.self !== window.top);
    return () => revokeAllObjectUrls();
  }, []);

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
      const g = genreNodes[i].textContent?.trim();
      if (g && !genres.some((existing) => existing.toLowerCase() === g.toLowerCase())) {
        genres.push(g);
      }
    }

    const actors: Actor[] = [];
    const actorNodes = xmlDoc.getElementsByTagName('actor');
    for (let i = 0; i < actorNodes.length; i++) {
      const node = actorNodes[i];
      const name = node.getElementsByTagName('name')[0]?.textContent?.trim() || '';
      const role = node.getElementsByTagName('role')[0]?.textContent?.trim() || '';
      const thumb = node.getElementsByTagName('thumb')[0]?.textContent?.trim() || '';
      if (name) {
        actors.push({ name, role, thumb });
      }
    }

    const rawYear = getText('year') || getText('premiered') || getText('releasedate');
    const yearMatch = rawYear.match(/\d{4}/);

    return {
      title: getText('title').trim(),
      originalTitle: getText('originaltitle').trim(),
      year: yearMatch ? yearMatch[0] : '',
      plot: getText('plot').trim(),
      tagline: getText('tagline').trim(),
      genre: genres.join(', '),
      director: getText('director').trim(),
      screenwriters: (getText('credits') || getText('screenwriter')).trim(),
      contentRating: getText('mpaa').trim(),
      actors
    };
  };

  const findImageInDirHandle = async (
    dirHandle: any,
    candidateNames: string[]
  ): Promise<string | undefined> => {
    for (const cName of candidateNames) {
      for (const ext of IMAGE_EXTENSIONS) {
        try {
          const handle = await dirHandle.getFileHandle(`${cName}${ext}`);
          const file = await handle.getFile();
          return trackObjectUrl(URL.createObjectURL(file));
        } catch {
          continue;
        }
      }
    }
    return undefined;
  };

  const scanDirectory = async (dirHandle: any, path = '', depth = 0): Promise<Movie[]> => {
    if (depth > 12) return [];
    let foundMovies: Movie[] = [];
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
      for await (const entry of dirHandle.values()) {
        iterations++;
        if (iterations % 100 === 0) await new Promise((resolve) => setTimeout(resolve, 0));

        if (entry.kind === 'directory') {
          const lowerName = entry.name.toLowerCase();
          if (entry.name.startsWith('.') || IGNORED_DIRS.includes(lowerName)) continue;

          const subMovies = await scanDirectory(entry, path + entry.name + '/', depth + 1);
          foundMovies = foundMovies.concat(subMovies);
        } else if (entry.kind === 'file') {
          const name = entry.name as string;
          const lowerName = name.toLowerCase();

          const hasVideoExt = VIDEO_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
          const looksLikeMovie =
            DIRTY_PATTERN.test(lowerName) &&
            !lowerName.endsWith('.txt') &&
            !lowerName.endsWith('.nfo') &&
            !lowerName.endsWith('.jpg') &&
            !lowerName.endsWith('.srt');

          if (hasVideoExt || looksLikeMovie) {
            const lastDotIndex = name.lastIndexOf('.');
            const baseName = lastDotIndex !== -1 ? name.substring(0, lastDotIndex) : name;
            const fileData = await (entry as FileSystemFileHandle).getFile();

            let movieData: Partial<Movie> = {
              id: path + name,
              videoFileName: name,
              videoFileHandle: entry,
              title: baseName,
              lastModified: fileData.lastModified
            };

            try {
              let nfoHandle;
              try {
                nfoHandle = await dirHandle.getFileHandle(`${baseName}.nfo`);
              } catch {
                nfoHandle = await dirHandle.getFileHandle('movie.nfo');
              }
              if (nfoHandle) {
                const file = await nfoHandle.getFile();
                const text = await file.text();
                const nfoData = parseNfo(text);
                movieData = { ...movieData, ...nfoData, title: nfoData.title || baseName };
              }
            } catch {
              /* Nessun NFO trovato */
            }

            movieData.posterUrl = await findImageInDirHandle(dirHandle, [
              `${baseName}-poster`,
              'poster',
              'folder',
              baseName
            ]);

            movieData.fanartUrl = await findImageInDirHandle(dirHandle, [
              `${baseName}-fanart`,
              'fanart',
              'backdrop',
              `${baseName}-backdrop`
            ]);

            foundMovies.push(movieData as Movie);
          }
        }
      }
    } catch (scanErr) {
      console.error('Errore scansione cartella:', scanErr);
    }

    return foundMovies;
  };

  const applyScannedMovies = (scannedMovies: Movie[]) => {
    scannedMovies.sort((a, b) => a.title.localeCompare(b.title));
    setMovies(scannedMovies);

    const recent = [...scannedMovies]
      .sort((a, b) => b.lastModified - a.lastModified)
      .slice(0, 10);
    setRecentMovies(recent);

    if (scannedMovies.length === 0) {
      setError('Nessun file video trovato nella cartella selezionata.');
    }
  };

  const loadMoviesFromFileList = async (files: File[], rootNameOverride?: string) => {
    setLoading(true);
    setError('');
    revokeAllObjectUrls();

    let rootFolderName = rootNameOverride || 'Cartella selezionata';
    const dirFilesMap = new Map<string, Record<string, File>>();
    const candidateVideos: {
      name: string;
      file: File;
      path: string;
      relativeDir: string;
    }[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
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

    const scannedMovies: Movie[] = [];
    for (const v of candidateVideos) {
      const lastDotIndex = v.name.lastIndexOf('.');
      const baseName = lastDotIndex !== -1 ? v.name.substring(0, lastDotIndex) : v.name;
      const siblings = dirFilesMap.get(v.relativeDir) || {};

      let movieData: Partial<Movie> = {
        id: v.path,
        title: baseName,
        videoFileName: v.name,
        videoFileHandle: null,
        lastModified: v.file.lastModified
      };

      const nfoFile = siblings[`${baseName.toLowerCase()}.nfo`] || siblings['movie.nfo'];
      if (nfoFile) {
        try {
          const nfoData = parseNfo(await nfoFile.text());
          movieData = { ...movieData, ...nfoData, title: nfoData.title || baseName };
        } catch {
          /* Ignore invalid XML */
        }
      }

      const findSiblingImage = (names: string[]) => {
        for (const cName of names) {
          for (const ext of IMAGE_EXTENSIONS) {
            const imgFile = siblings[`${cName}${ext}`.toLowerCase()];
            if (imgFile) {
              return trackObjectUrl(URL.createObjectURL(imgFile));
            }
          }
        }
        return undefined;
      };

      movieData.posterUrl = findSiblingImage([
        `${baseName}-poster`,
        'poster',
        'folder',
        baseName
      ]);
      movieData.fanartUrl = findSiblingImage([
        `${baseName}-fanart`,
        'fanart',
        'backdrop',
        `${baseName}-backdrop`
      ]);

      scannedMovies.push(movieData as Movie);
    }

    setFolderName(rootFolderName);
    applyScannedMovies(scannedMovies);
    setLoading(false);
    return rootFolderName;
  };

  // Auto-load shared folder when entering Movie Catalog from another section
  useEffect(() => {
    if (loadedFromSharedRef.current || !sharedLibrary) return;
    loadedFromSharedRef.current = true;

    const loadShared = async () => {
      if (sharedLibrary.dirHandle) {
        setLoading(true);
        setError('');
        revokeAllObjectUrls();
        setFolderName(sharedLibrary.folderName);
        try {
          const scanned = await scanDirectory(sharedLibrary.dirHandle);
          applyScannedMovies(scanned);
        } catch (err) {
          console.error('Errore ricaricamento libreria condivisa:', err);
        } finally {
          setLoading(false);
        }
      } else if (sharedLibrary.fileList && sharedLibrary.fileList.length > 0) {
        await loadMoviesFromFileList(sharedLibrary.fileList, sharedLibrary.folderName);
      }
    };

    loadShared();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedLibrary]);

  const handleLoadLibrary = async () => {
    if (isIframe || !window.showDirectoryPicker) {
      fileInputRef.current?.click();
      return;
    }

    try {
      const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
      setLoading(true);
      setError('');
      revokeAllObjectUrls();
      const name = dirHandle.name || 'Cartella selezionata';
      setFolderName(name);
      onLibraryChange({ folderName: name, dirHandle, fileList: null });

      const scannedMovies = await scanDirectory(dirHandle);
      applyScannedMovies(scannedMovies);
    } catch (err: any) {
      console.error(err);
      if (err.name === 'SecurityError' || err.message?.includes('Cross origin sub frames')) {
        fileInputRef.current?.click();
      } else if (err.name !== 'AbortError') {
        setError(
          `Errore durante la selezione: ${
            err.message || 'Impossibile accedere alla cartella'
          }. Assicurati di non selezionare un'intera unità di sistema (es. C:).`
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleManualLibrarySelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const filesArray: File[] = Array.from(fileList as FileList);
    e.target.value = '';
    const rootName = await loadMoviesFromFileList(filesArray);
    onLibraryChange({ folderName: rootName, dirHandle: null, fileList: filesArray });
  };

  // Dynamically get unique genres list
  const genres: string[] = [
    ALL_GENRES,
    ...Array.from(
      new Set<string>(
        (movies || [])
          .map((m) => m.genre || '')
          .flatMap((g) => g.split(',').map((s) => s.trim()))
          .filter((s) => s.length > 0)
      )
    ).sort((a, b) => a.localeCompare(b, 'it'))
  ];

  const filteredMovies = (movies || [])
    .filter((m) => {
      if (!m || !m.title) return false;
      const search = (searchQuery || '').toLowerCase();
      const titleMatch = m.title.toLowerCase().includes(search);
      const genreSearchMatch = m.genre ? m.genre.toLowerCase().includes(search) : false;
      const directorMatch = m.director ? m.director.toLowerCase().includes(search) : false;
      const matchesSearch = titleMatch || genreSearchMatch || directorMatch;

      const matchesGenre =
        selectedGenre === ALL_GENRES ||
        Boolean(
          m.genre &&
            m.genre
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .includes(selectedGenre.toLowerCase())
        );

      return matchesSearch && matchesGenre;
    })
    .sort((a, b) => {
      let comparison = 0;
      if (sortBy === 'title') {
        comparison = a.title.localeCompare(b.title);
      } else if (sortBy === 'year') {
        const yearA = parseInt(a.year || '0', 10) || 0;
        const yearB = parseInt(b.year || '0', 10) || 0;
        comparison = yearA - yearB;
      } else if (sortBy === 'date_added') {
        comparison = a.lastModified - b.lastModified;
      }
      return sortOrder === 'asc' ? comparison : -comparison;
    });

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-50 font-sans flex flex-col">
      {/* Top Navigation */}
      <div className="sticky top-0 z-40 bg-neutral-950/80 backdrop-blur-xl border-b border-neutral-800/60 px-6 py-2 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="p-2 -ml-2 hover:bg-neutral-800 rounded-xl text-neutral-400 hover:text-white transition-colors"
            title="Torna alla Home"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="w-12 h-12 flex items-center justify-center shrink-0">
            <Logo className="w-full h-full drop-shadow-[0_0_12px_rgba(255,0,128,0.25)]" />
          </div>
          <div className="flex flex-col min-w-0">
            <h1 className="text-xl font-bold bg-gradient-to-r from-white to-neutral-400 bg-clip-text text-transparent truncate">
              Catalogo Film
            </h1>
            <p className="text-[10px] font-medium text-neutral-500 uppercase tracking-widest leading-none mt-0.5 truncate">
              Progettato e sviluppato da Fiore Luongo
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="relative hidden sm:block">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" />
            <input
              type="text"
              placeholder="Cerca film, genere, regista..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-neutral-900 border border-neutral-800 rounded-full pl-10 pr-4 py-2 text-sm focus:border-purple-500 outline-none w-56 transition-all focus:w-72"
            />
          </div>
          <input
            type="file"
            // @ts-ignore
            webkitdirectory="true"
            directory="true"
            multiple
            className="hidden"
            ref={fileInputRef}
            onChange={handleManualLibrarySelection}
          />
          <button
            type="button"
            onClick={handleLoadLibrary}
            className="flex items-center gap-2 bg-purple-600 hover:bg-purple-500 text-white px-5 py-2 rounded-full font-medium text-sm transition-colors shadow-[0_0_15px_rgba(147,51,234,0.3)]"
          >
            <FolderOpen className="w-4 h-4" />
            {movies.length > 0 ? 'Cambia Cartella' : 'Carica Libreria'}
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 p-6 md:p-8">
        {isIframe && (
          <div className="mb-6 bg-gradient-to-r from-purple-600/20 to-blue-600/20 border border-purple-500/50 text-white p-4 rounded-2xl shadow-xl backdrop-blur-sm flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="p-2.5 bg-purple-500 rounded-xl shadow-lg shadow-purple-500/40">
                <Library className="w-6 h-6 text-white" />
              </div>
              <div>
                <h3 className="text-base font-bold">Modalità Compatibilità Anteprima</h3>
                <p className="text-xs text-neutral-300">
                  Puoi caricare la cartella anche qui (con file .nfo e locandine). Per modificare direttamente i file su disco, apri in una nuova scheda.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => window.open(window.location.href, '_blank')}
              className="w-full md:w-auto px-5 py-2 bg-white text-purple-600 hover:bg-neutral-100 rounded-xl font-bold text-xs transition-all shadow-xl whitespace-nowrap"
            >
              APRI IN NUOVA SCHEDA
            </button>
          </div>
        )}

        {error && (
          <div className="mb-6 bg-red-500/10 border border-red-500/50 text-red-400 p-4 rounded-xl text-sm">
            {error}
          </div>
        )}

        {loading ? (
          <div className="h-full flex flex-col items-center justify-center text-neutral-500 space-y-4 mt-32">
            <div className="w-12 h-12 border-4 border-purple-500/30 border-t-purple-500 rounded-full animate-spin" />
            <p className="text-lg animate-pulse">Scansione della libreria in corso...</p>
          </div>
        ) : movies.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-neutral-500 mt-32">
            <Library className="w-24 h-24 mb-6 opacity-20" />
            <h2 className="text-2xl font-bold text-neutral-400 mb-2">Nessun film caricato</h2>
            <p className="max-w-md text-center text-sm">
              Clicca su &quot;Carica Libreria&quot; e seleziona la cartella principale dei tuoi film. L&apos;app leggerà automaticamente i video, le locandine e i file .nfo.
            </p>
          </div>
        ) : (
          <div className="space-y-12">
            {/* Genre Filters & Sorting Control Center */}
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center justify-between bg-neutral-900/30 p-4 rounded-2xl border border-neutral-800/60 backdrop-blur-md">
              <div className="flex items-center gap-2 overflow-x-auto pb-2 lg:pb-0 scrollbar-none shrink-0 max-w-full lg:max-w-[65%]">
                <span className="text-xs font-black text-neutral-500 uppercase tracking-widest shrink-0 mr-1">
                  Generi:
                </span>
                {genres.map((genre) => (
                  <button
                    type="button"
                    key={genre}
                    onClick={() => setSelectedGenre(genre)}
                    className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all shrink-0 ${
                      selectedGenre === genre
                        ? 'bg-purple-600 text-white border-purple-500 shadow-lg shadow-purple-900/30'
                        : 'bg-neutral-900/80 hover:bg-neutral-800 text-neutral-400 hover:text-white border-neutral-800'
                    }`}
                  >
                    {genre === ALL_GENRES ? 'Tutti i generi' : genre}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 shrink-0 flex-wrap">
                {folderName && (
                  <span className="text-[11px] text-neutral-400 bg-neutral-900 border border-neutral-800 px-2.5 py-1 rounded-lg">
                    Cartella: <strong className="text-neutral-200">{folderName}</strong> ({movies.length})
                  </span>
                )}
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-black text-neutral-500 uppercase tracking-widest">
                    Ordina:
                  </span>
                  <select
                    value={sortBy}
                    onChange={(e: any) => setSortBy(e.target.value)}
                    className="bg-neutral-900/80 border border-neutral-800 rounded-lg px-2.5 py-1.5 text-xs font-bold text-neutral-200 outline-none focus:border-purple-500"
                  >
                    <option value="title">Titolo (A-Z)</option>
                    <option value="year">Anno di uscita</option>
                    <option value="date_added">Aggiunto di recente</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                  className="p-1 px-3 bg-neutral-900/80 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 hover:text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all"
                  title="Inverti ordine"
                >
                  <span className="font-bold">
                    {sortOrder === 'asc' ? 'Crescente ↑' : 'Decrescente ↓'}
                  </span>
                </button>
              </div>
            </div>

            {/* Recently Added Section */}
            {recentMovies.length > 0 && !searchQuery && selectedGenre === ALL_GENRES && (
              <section>
                <div className="flex items-center gap-3 mb-6">
                  <div className="p-2 bg-purple-600/20 rounded-lg">
                    <Clock className="w-5 h-5 text-purple-400" />
                  </div>
                  <h2 className="text-xl font-bold text-white">Aggiunti di Recente</h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {recentMovies.map((movie) => (
                    <motion.div
                      key={`recent-${movie.id}`}
                      whileHover={{ y: -4 }}
                      onClick={() => setSelectedMovie(movie)}
                      className="group cursor-pointer bg-neutral-900/40 border border-neutral-800/50 rounded-2xl p-3 hover:bg-neutral-800/40 transition-all flex gap-4"
                    >
                      <div className="relative w-20 aspect-[2/3] rounded-xl overflow-hidden bg-neutral-900 border border-neutral-800 shadow-lg flex-shrink-0">
                        {movie.posterUrl ? (
                          <img
                            src={movie.posterUrl}
                            alt={movie.title || 'Film'}
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-neutral-700">
                            <Film className="w-7 h-7" />
                          </div>
                        )}
                      </div>
                      <div className="flex-1 min-w-0 py-1 flex flex-col justify-between">
                        <div>
                          <h3 className="font-bold text-sm text-neutral-200 truncate group-hover:text-purple-400 transition-colors">
                            {movie.title || 'Titolo non disponibile'}
                          </h3>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-[10px] text-neutral-500 font-medium">
                              {movie.year || 'N/D'}
                            </span>
                            {movie.genre && (
                              <span className="text-[10px] text-purple-400/80 font-bold truncate max-w-[110px]">
                                {movie.genre.split(',')[0]}
                              </span>
                            )}
                          </div>
                        </div>
                        {movie.director && (
                          <div className="text-[10px] text-neutral-500 truncate">
                            <span className="font-bold uppercase tracking-tighter text-neutral-600 mr-1">
                              Regia:
                            </span>
                            {movie.director}
                          </div>
                        )}
                      </div>
                    </motion.div>
                  ))}
                </div>
              </section>
            )}

            {/* All Movies Grid — Proper 2:3 Poster Ratio */}
            <section>
              <div className="flex items-center gap-3 mb-6">
                <div className="p-2 bg-blue-600/20 rounded-lg">
                  <Library className="w-5 h-5 text-blue-400" />
                </div>
                <h2 className="text-xl font-bold text-white">
                  {searchQuery
                    ? `Risultati per "${searchQuery}"`
                    : selectedGenre !== ALL_GENRES
                    ? `Genere: ${selectedGenre}`
                    : 'Tutti i Film'}
                </h2>
              </div>

              {filteredMovies.length === 0 ? (
                <div className="p-12 text-center bg-neutral-900/10 border border-neutral-800/50 rounded-2xl">
                  <Film className="w-12 h-12 text-neutral-600 mx-auto mb-3 opacity-60" />
                  <p className="text-sm text-neutral-400">
                    Nessun film corrisponde ai filtri impostati.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
                  {filteredMovies.map((movie) => (
                    <motion.div
                      key={movie.id}
                      layoutId={`movie-${movie.id}`}
                      onClick={() => setSelectedMovie(movie)}
                      className="group cursor-pointer bg-neutral-900/30 border border-neutral-800/40 rounded-2xl p-2.5 hover:bg-neutral-800/40 hover:border-purple-500/40 transition-all flex flex-col gap-2.5"
                    >
                      <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-neutral-900 border border-neutral-800 shadow-lg">
                        {movie.posterUrl || movie.fanartUrl ? (
                          <img
                            src={movie.posterUrl || movie.fanartUrl}
                            alt={movie.title || 'Film'}
                            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center text-neutral-700 gap-2 p-2 text-center">
                            <Film className="w-10 h-10" />
                            <span className="text-[10px] text-neutral-600 font-medium">
                              Nessuna locandina
                            </span>
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-end p-3">
                          <p className="text-[10px] text-neutral-200 line-clamp-3 leading-tight italic">
                            {movie.plot || 'Nessuna trama disponibile.'}
                          </p>
                        </div>
                      </div>
                      <div className="space-y-1.5 px-0.5">
                        <div className="flex justify-between items-start gap-2">
                          <h3 className="font-bold text-xs text-neutral-100 truncate group-hover:text-purple-400 transition-colors flex-1">
                            {movie.title || 'Titolo non disponibile'}
                          </h3>
                          <span className="text-[10px] font-bold text-neutral-400 bg-neutral-800 px-1.5 py-0.5 rounded shrink-0">
                            {movie.year || 'N/D'}
                          </span>
                        </div>

                        <div className="flex flex-col gap-0.5">
                          {movie.genre && (
                            <div className="flex items-center gap-1.5">
                              <Film className="w-3 h-3 text-purple-500/70 shrink-0" />
                              <span className="text-[10px] text-neutral-400 truncate">
                                {movie.genre}
                              </span>
                            </div>
                          )}
                          {movie.director && (
                            <div className="flex items-center gap-1.5">
                              <Star className="w-3 h-3 text-yellow-500/70 shrink-0" />
                              <span className="text-[10px] text-neutral-400 truncate">
                                Regia: {movie.director}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Expanded Cinematic Movie Details Modal */}
      <AnimatePresence>
        {selectedMovie && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedMovie(null)}
              className="absolute inset-0 bg-black/95 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-4xl bg-neutral-900 rounded-[2.5rem] border border-neutral-800 shadow-2xl overflow-hidden flex flex-col max-h-[85vh] md:max-h-[90vh]"
            >
              {/* Top Backdrop Visual (Landscape) */}
              <div className="w-full h-48 md:h-64 relative bg-neutral-950 flex-shrink-0 overflow-hidden">
                {selectedMovie.fanartUrl ? (
                  <img
                    src={selectedMovie.fanartUrl}
                    alt="Sfondo"
                    className="w-full h-full object-cover opacity-60"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-r from-purple-900/40 via-neutral-950 to-indigo-900/40 opacity-70" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-neutral-950 via-neutral-900/30 to-transparent" />

                <div className="absolute top-6 right-6 flex items-center gap-2 z-10">
                  <button
                    type="button"
                    onClick={() =>
                      onEditMovie({
                        path: selectedMovie.id,
                        name: selectedMovie.videoFileName
                      })
                    }
                    className="flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg transition-all"
                  >
                    <FileEdit className="w-3.5 h-3.5" />
                    Modifica Metadati
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedMovie(null)}
                    className="p-2 rounded-full bg-black/60 hover:bg-neutral-800 text-neutral-300 hover:text-white transition-all border border-neutral-800/80 shadow-lg"
                    title="Chiudi"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Scrollable Layout Content */}
              <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6 min-h-0 relative z-10 -mt-20 md:-mt-[7rem]">
                <div className="flex flex-col md:flex-row gap-6 items-start">
                  {/* Floating Poster */}
                  <div className="w-40 md:w-52 shrink-0 aspect-[2/3] rounded-2xl overflow-hidden bg-neutral-950 border border-neutral-700 shadow-2xl relative z-20">
                    {selectedMovie.posterUrl ? (
                      <img
                        src={selectedMovie.posterUrl}
                        alt={selectedMovie.title}
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-neutral-700 gap-2">
                        <Film className="w-12 h-12 text-neutral-600" />
                        <span className="text-[10px] text-neutral-600 font-bold uppercase">
                          Nessuna locandina
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Primary Info */}
                  <div className="flex-1 space-y-3.5 min-w-0 pt-0 md:pt-[3rem]">
                    <div>
                      <h2 className="text-3xl md:text-4xl font-extrabold text-white tracking-tight leading-tight drop-shadow-md">
                        {selectedMovie.title}
                      </h2>
                      {selectedMovie.originalTitle &&
                        selectedMovie.originalTitle !== selectedMovie.title && (
                          <p className="text-xs text-neutral-400 font-medium">
                            Titolo originale: {selectedMovie.originalTitle}
                          </p>
                        )}
                      {selectedMovie.tagline && (
                        <p className="text-xs italic text-purple-400 font-bold mt-1 bg-purple-500/5 px-2.5 py-1 rounded inline-block border border-purple-500/10">
                          &quot;{selectedMovie.tagline}&quot;
                        </p>
                      )}
                    </div>

                    {/* Metadata Badges */}
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedMovie.year && (
                        <span className="text-[10px] font-bold text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded-md border border-blue-500/20">
                          {selectedMovie.year}
                        </span>
                      )}
                      {selectedMovie.contentRating && (
                        <span className="text-[10px] font-bold text-red-400 bg-red-500/10 px-2 py-0.5 rounded-md border border-red-500/20 uppercase tracking-wider font-mono">
                          {selectedMovie.contentRating}
                        </span>
                      )}
                      {selectedMovie.genre &&
                        selectedMovie.genre.split(',').map((g, idx) => (
                          <span
                            key={idx}
                            className="text-[10px] font-bold text-neutral-300 bg-neutral-800 px-2 py-0.5 rounded-md border border-neutral-700"
                          >
                            {g.trim()}
                          </span>
                        ))}
                    </div>

                    {selectedMovie.plot && (
                      <p className="text-neutral-300 text-sm leading-relaxed max-w-2xl bg-neutral-950/40 p-4 rounded-xl border border-neutral-800">
                        {selectedMovie.plot}
                      </p>
                    )}

                    {/* Directing & Writing Teams */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-neutral-800/40">
                      {selectedMovie.director && (
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-black text-neutral-500 uppercase tracking-wider block">
                            Regia
                          </span>
                          <span className="text-xs text-neutral-200 font-bold">
                            {selectedMovie.director}
                          </span>
                        </div>
                      )}
                      {selectedMovie.screenwriters && (
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-black text-neutral-500 uppercase tracking-wider block">
                            Sceneggiatura
                          </span>
                          <span className="text-xs text-neutral-200 font-bold">
                            {selectedMovie.screenwriters}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Cast and Actors Horizontally Scrolling list */}
                <div className="border-t border-neutral-800/60 pt-5">
                  <h3 className="text-xs font-black uppercase tracking-widest text-neutral-400 mb-3">
                    Cast &amp; Attori Principali
                  </h3>

                  {!selectedMovie.actors || selectedMovie.actors.length === 0 ? (
                    <p className="text-neutral-500 text-xs italic">
                      La lista del cast non è registrata nel file .nfo. Clicca su &quot;Modifica Metadati&quot; per cercarla con l&apos;IA.
                    </p>
                  ) : (
                    <div className="flex gap-4 overflow-x-auto pb-4 pr-2 scrollbar-thin scrollbar-thumb-neutral-800 scrollbar-track-transparent">
                      {selectedMovie.actors.map((actor, idx) => (
                        <div
                          key={idx}
                          className="flex gap-3 items-center p-2 bg-neutral-950/60 rounded-xl border border-neutral-800/80 shrink-0 min-w-[210px] max-w-[240px]"
                        >
                          <div className="w-12 h-12 rounded-full bg-neutral-800 border border-neutral-700 overflow-hidden shrink-0 flex items-center justify-center shadow-md">
                            {actor.thumb ? (
                              <img
                                src={actor.thumb}
                                alt={actor.name}
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <span className="text-xs text-neutral-500 font-extrabold uppercase">
                                {actor.name.charAt(0)}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-white truncate leading-tight">
                              {actor.name}
                            </p>
                            <p className="text-[10px] text-neutral-400 truncate mt-0.5">
                              {actor.role || 'Nessun ruolo'}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Original File Info Footnote */}
                <div className="bg-neutral-950/40 p-3 rounded-lg border border-neutral-800/50 flex items-center justify-between text-[10px] text-neutral-500 font-mono mt-4">
                  <span className="truncate max-w-[70%]">
                    File: {selectedMovie.videoFileName}
                  </span>
                  <span className="shrink-0 bg-neutral-900 border border-neutral-800 px-2 py-0.5 rounded">
                    ID: {selectedMovie.id.substring(0, 16)}...
                  </span>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
