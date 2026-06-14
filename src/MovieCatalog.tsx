import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowLeft, FolderOpen, Play, Info, Search, Star, Clock, Calendar, Library, Film, X } from 'lucide-react';
import { Logo } from './components/Logo';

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

const VIDEO_EXTENSIONS = [
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v', 
  '.ts', '.m2ts', '.vob', '.3gp', '.mpg', '.mpeg', '.divx', '.xvid', '.asf', '.rmvb',
  '.iso', '.m2t', '.m1v', '.m2v', '.mp2', '.mpeg4', '.div', '.ogm', '.ogv', '.qt',
  '.rm', '.m4p', '.m4b', '.m4r', '.f4v', '.f4p', '.f4a', '.f4b',
  '.3g2', '.mod', '.tod', '.vro', '.dvr-ms', '.amv', '.mjp', '.mjpeg'
];

const DIRTY_PATTERN = /(1080p|720p|2160p|4k|bluray|bdrip|brrip|dvdrip|web-dl|webrip|x264|h264|hevc|x265|ita|eng|dts|ac3|aac|multisub|remux|xvid|divx|h265|h.264|h.265|10bit|hdr|dovi|vision|atvp|amzn|netflix|nf|dnp|dsnp|cyber|iamable|juggs|rarbg|ettv|tpx|tgx|psa|qxr|yify|yts|evans|galaxy|mkv|mp4|avi)/i;

export default function MovieCatalog({ onBack }: { onBack: () => void }) {
  const [movies, setMovies] = useState<Movie[]>([]);
  const [recentMovies, setRecentMovies] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isIframe, setIsIframe] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
  const [selectedGenre, setSelectedGenre] = useState<string>('All');
  const [sortBy, setSortBy] = useState<'title' | 'year' | 'date_added'>('title');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIsIframe(window.self !== window.top);
  }, []);

  const parseNfo = (xmlText: string) => {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlText, "text/xml");
    
    const getText = (tag: string) => {
      const node = xmlDoc.getElementsByTagName(tag)[0];
      return node ? node.textContent || '' : '';
    };

    const actors: Actor[] = [];
    const actorNodes = xmlDoc.getElementsByTagName('actor');
    for (let i = 0; i < actorNodes.length; i++) {
      const node = actorNodes[i];
      const name = node.getElementsByTagName('name')[0]?.textContent || '';
      const role = node.getElementsByTagName('role')[0]?.textContent || '';
      const thumb = node.getElementsByTagName('thumb')[0]?.textContent || '';
      if (name) {
        actors.push({ name, role, thumb });
      }
    }

    return {
      title: getText('title'),
      originalTitle: getText('originaltitle'),
      year: getText('year') || getText('premiered')?.substring(0, 4),
      plot: getText('plot'),
      tagline: getText('tagline'),
      genre: getText('genre'),
      director: getText('director'),
      screenwriters: getText('credits') || getText('screenwriter'),
      contentRating: getText('mpaa'),
      actors
    };
  };

  const scanDirectory = async (dirHandle: any, path = '', depth = 0): Promise<Movie[]> => {
    if (depth > 12) return []; // Profondità aumentata per librerie complesse
    let foundMovies: Movie[] = [];
    const IGNORED_DIRS = ['.git', '.trashes', 'system volume information', 'node_modules', '$recycle.bin', 'metadata', 'backups'];
    let iterations = 0;
    
    try {
      for await (const entry of dirHandle.values()) {
        iterations++;
        if (iterations % 100 === 0) await new Promise(resolve => setTimeout(resolve, 0)); // Yield to UI
        
        if (entry.kind === 'directory') {
          const lowerName = entry.name.toLowerCase();
          if (entry.name.startsWith('.') || IGNORED_DIRS.includes(lowerName)) continue;
          
          const subMovies = await scanDirectory(entry, path + entry.name + '/', depth + 1);
          foundMovies = foundMovies.concat(subMovies);
        } else if (entry.kind === 'file') {
          const name = entry.name as string;
          const lowerName = name.toLowerCase();
          
          const hasVideoExt = VIDEO_EXTENSIONS.some(ext => lowerName.endsWith(ext));
          const looksLikeMovie = DIRTY_PATTERN.test(lowerName) && !lowerName.endsWith('.txt') && !lowerName.endsWith('.nfo') && !lowerName.endsWith('.jpg') && !lowerName.endsWith('.srt');

          if (hasVideoExt || looksLikeMovie) {
            const lastDotIndex = name.lastIndexOf('.');
            const baseName = lastDotIndex !== -1 ? name.substring(0, lastDotIndex) : name;
            const fileData = await (entry as FileSystemFileHandle).getFile();
            
            let movieData: Partial<Movie> = {
              id: path + name,
              videoFileName: name,
              videoFileHandle: entry,
              title: baseName, // Fallback title
              lastModified: fileData.lastModified
            };

            // Try to find NFO
            try {
              let nfoHandle;
              try { nfoHandle = await dirHandle.getFileHandle(`${baseName}.nfo`); }
              catch { nfoHandle = await dirHandle.getFileHandle(`movie.nfo`); }
              
              if (nfoHandle) {
                const file = await nfoHandle.getFile();
                const text = await file.text();
                const nfoData = parseNfo(text);
                movieData = { ...movieData, ...nfoData, title: nfoData.title || baseName };
              }
            } catch (e) { /* No NFO found */ }

            // Try to find Poster
            try {
              let posterHandle;
              try { posterHandle = await dirHandle.getFileHandle(`${baseName}-poster.jpg`); }
              catch { 
                try { posterHandle = await dirHandle.getFileHandle(`poster.jpg`); }
                catch { posterHandle = await dirHandle.getFileHandle(`folder.jpg`); }
              }
              
              if (posterHandle) {
                const file = await posterHandle.getFile();
                movieData.posterUrl = URL.createObjectURL(file);
              }
            } catch (e) { /* No poster found */ }

            // Try to find Fanart / Backdrop (landscape)
            try {
              let fanartHandle;
              try { fanartHandle = await dirHandle.getFileHandle(`${baseName}-fanart.jpg`); }
              catch {
                try { fanartHandle = await dirHandle.getFileHandle(`fanart.jpg`); }
                catch {
                  try { fanartHandle = await dirHandle.getFileHandle(`backdrop.jpg`); }
                  catch { fanartHandle = await dirHandle.getFileHandle(`${baseName}-backdrop.jpg`); }
                }
              }
              
              if (fanartHandle) {
                const file = await fanartHandle.getFile();
                movieData.fanartUrl = URL.createObjectURL(file);
              }
            } catch (e) { /* No fanart found */ }

            foundMovies.push(movieData as Movie);
          }
        }
      }
    } catch (error) {
      console.error("Error scanning directory:", error);
    }
    
    return foundMovies;
  };

  const handleLoadLibrary = async () => {
    if (isIframe) {
      const confirm = window.confirm("SICUREZZA BROWSER: L'accesso ai file locali è bloccato nell'anteprima. Vuoi aprire l'app in una nuova scheda per sbloccare tutte le funzionalità?");
      if (confirm) {
        window.open(window.location.href, '_blank');
      }
      return;
    }

    // Firefox Fallback
    if (!window.showDirectoryPicker) {
      fileInputRef.current?.click();
      return;
    }

    try {
      const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
      setLoading(true);
      setError('');
      const scannedMovies = await scanDirectory(dirHandle);
      
      // Sort alphabetically
      scannedMovies.sort((a, b) => a.title.localeCompare(b.title));
      setMovies(scannedMovies);

      // Get recently added (top 10)
      const recent = [...scannedMovies].sort((a, b) => b.lastModified - a.lastModified).slice(0, 10);
      setRecentMovies(recent);
      
      if (scannedMovies.length === 0) {
        setError("Nessun file video trovato nella cartella selezionata.");
      }
    } catch (error: any) {
      console.error(error);
      if (error.name === 'SecurityError' || error.message?.includes('Cross origin sub frames')) {
        setError("SICUREZZA BROWSER: L'anteprima blocca l'accesso ai file. Per vedere il catalogo completo con locandine e dettagli, clicca su 'Apri in una nuova scheda' in alto a destra.");
      } else if (error.name !== 'AbortError') {
        setError(`Errore durante la selezione: ${error.message || 'Impossibile accedere alla cartella'}. Assicurati di non selezionare un'intera unità di sistema (es. C:).`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleManualLibrarySelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setLoading(true);
    setError('');
    
    const scannedMovies: Movie[] = [];
    for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        const name = file.name;
        const lowerName = name.toLowerCase();
        
        const hasVideoExt = VIDEO_EXTENSIONS.some(ext => lowerName.endsWith(ext));
        const looksLikeMovie = DIRTY_PATTERN.test(lowerName) && !lowerName.endsWith('.txt') && !lowerName.endsWith('.nfo') && !lowerName.endsWith('.jpg') && !lowerName.endsWith('.srt');

        if (hasVideoExt || looksLikeMovie) {
            const lastDotIndex = name.lastIndexOf('.');
            const baseName = lastDotIndex !== -1 ? name.substring(0, lastDotIndex) : name;
            
            scannedMovies.push({
                id: (file as any).webkitRelativePath || name,
                title: baseName,
                videoFileName: name,
                videoFileHandle: null, // No handle in manual mode
                lastModified: file.lastModified
            });
        }
    }

    // Sort alphabetically
    scannedMovies.sort((a, b) => a.title.localeCompare(b.title));
    setMovies(scannedMovies);

    // Get recently added (top 10)
    const recent = [...scannedMovies].sort((a, b) => b.lastModified - a.lastModified).slice(0, 10);
    setRecentMovies(recent);
    
    setLoading(false);

    if (scannedMovies.length === 0) {
        setError("Nessun file video trovato nella cartella selezionata.");
    }
  };

  // Dynamically get unique genres list
  const genres = ['All', ...Array.from(new Set(
    (movies || [])
      .map(m => m.genre || '')
      .flatMap(g => g.split(',').map(s => s.trim()))
      .filter(s => s.length > 0)
  ))].sort();

  const filteredMovies = (movies || [])
    .filter(m => {
      if (!m || !m.title) return false;
      const search = (searchQuery || "").toLowerCase();
      const titleMatch = m.title.toLowerCase().includes(search);
      const genreSearchMatch = m.genre ? m.genre.toLowerCase().includes(search) : false;
      const directorMatch = m.director ? m.director.toLowerCase().includes(search) : false;
      const matchesSearch = titleMatch || genreSearchMatch || directorMatch;

      const matchesGenre = selectedGenre === 'All' || 
        (m.genre && m.genre.split(',').map(s => s.trim().toLowerCase()).includes(selectedGenre.toLowerCase()));

      return matchesSearch && matchesGenre;
    })
    .sort((a, b) => {
      let comparison = 0;
      if (sortBy === 'title') {
        comparison = a.title.localeCompare(b.title);
      } else if (sortBy === 'year') {
        const yearA = parseInt(a.year || '0') || 0;
        const yearB = parseInt(b.year || '0') || 0;
        comparison = yearA - yearB;
      } else if (sortBy === 'date_added') {
        comparison = a.lastModified - b.lastModified;
      }
      return sortOrder === 'asc' ? comparison : -comparison;
    });

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-50 font-sans flex flex-col">
      {/* Top Navigation */}
      <div className="sticky top-0 z-40 bg-neutral-950/80 backdrop-blur-xl border-b border-neutral-800/60 px-6 py-2 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button 
            onClick={onBack}
            className="p-2 -ml-2 hover:bg-neutral-800 rounded-xl text-neutral-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="w-12 h-12 flex items-center justify-center">
            <Logo className="w-full h-full drop-shadow-[0_0_12px_rgba(255,0,128,0.25)]" />
          </div>
          <div className="flex flex-col">
            <h1 className="text-xl font-bold bg-gradient-to-r from-white to-neutral-400 bg-clip-text text-transparent">
              Movie Catalog
            </h1>
            <p className="text-[10px] font-medium text-neutral-500 uppercase tracking-widest leading-none mt-0.5">
              Progettato e sviluppato da Fiore Luongo
            </p>
          </div>
        </div>
        
        <div className="flex items-center gap-4">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" />
            <input 
              type="text" 
              placeholder="Cerca film, genere..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-neutral-900 border border-neutral-800 rounded-full pl-10 pr-4 py-2 text-sm focus:border-purple-500 outline-none w-64 transition-all focus:w-80"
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
            onClick={handleLoadLibrary}
            className="flex items-center gap-2 bg-purple-600 hover:bg-purple-500 text-white px-5 py-2 rounded-full font-medium transition-colors shadow-[0_0_15px_rgba(147,51,234,0.3)]"
          >
            <FolderOpen className="w-4 h-4" />
            {movies.length > 0 ? 'Ricarica Libreria' : 'Carica Libreria'}
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 p-6 md:p-8">
        {isIframe && (
          <div className="mb-6 bg-gradient-to-r from-purple-600/20 to-blue-600/20 border border-purple-500/50 text-white p-6 rounded-2xl shadow-2xl backdrop-blur-sm flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-purple-500 rounded-2xl shadow-lg shadow-purple-500/40">
                <Library className="w-8 h-8 text-white" />
              </div>
              <div>
                <h3 className="text-xl font-bold">Sblocca il Catalogo Completo</h3>
                <p className="text-sm text-neutral-300">Per motivi di sicurezza del browser, l'accesso ai tuoi file locali è possibile solo in una scheda dedicata.</p>
              </div>
            </div>
            <button 
              onClick={() => window.open(window.location.href, '_blank')}
              className="w-full md:w-auto px-8 py-4 bg-white text-purple-600 hover:bg-neutral-100 rounded-xl font-black text-lg transition-all transform hover:scale-105 active:scale-95 shadow-xl"
            >
              SBLOCCA ORA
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
            <p className="max-w-md text-center">Clicca su "Carica Libreria" e seleziona la cartella principale dei tuoi film. L'app cercherà automaticamente i video, le locandine e i file .nfo.</p>
          </div>
        ) : (
          <div className="space-y-12">
            {/* Genre Filters & Sorting Control Center */}
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center justify-between bg-neutral-900/30 p-4 rounded-2xl border border-neutral-800/60 backdrop-blur-md">
              <div className="flex items-center gap-2 overflow-x-auto pb-2 lg:pb-0 scrollbar-none shrink-0 max-w-full lg:max-w-[65%]">
                <span className="text-xs font-black text-neutral-500 uppercase tracking-widest shrink-0 mr-1">Generi:</span>
                {genres.map((genre) => (
                  <button
                    type="button"
                    key={genre}
                    onClick={() => setSelectedGenre(genre)}
                    className={`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all shrink-0 ${
                      selectedGenre === genre
                        ? 'bg-purple-600 text-white border-purple-500 shadow-lg shadow-purple-900/30'
                        : 'bg-neutral-900/80 hover:bg-neutral-800 text-neutral-400 hover:text-white border-neutral-805'
                    }`}
                  >
                    {genre === 'All' ? 'Tutti i generi' : genre}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-black text-neutral-500 uppercase tracking-widest">Ordina:</span>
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
                  onClick={() => setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')}
                  className="p-1 px-3 bg-neutral-900/85 hover:bg-neutral-850 border border-neutral-800 text-neutral-300 hover:text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all"
                  title="Inverti ordine"
                >
                  <span className="font-bold">{sortOrder === 'asc' ? 'Crescente ↑' : 'Decrescente ↓'}</span>
                </button>
              </div>
            </div>

            {/* Recently Added Section - Only shown when no filters are active */}
            {(recentMovies || []).length > 0 && !searchQuery && selectedGenre === 'All' && (
              <section>
                <div className="flex items-center gap-3 mb-6">
                  <div className="p-2 bg-purple-600/20 rounded-lg animate-pulse">
                    <Clock className="w-5 h-5 text-purple-400" />
                  </div>
                  <h2 className="text-xl font-bold text-white">Aggiunti di Recente</h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                  {(recentMovies || []).map((movie) => {
                    if (!movie) return null;
                    return (
                      <motion.div 
                        key={`recent-${movie.id || Math.random()}`}
                        whileHover={{ y: -5 }}
                        onClick={() => setSelectedMovie(movie)}
                        className="group cursor-pointer bg-neutral-900/40 border border-neutral-800/50 rounded-2xl p-3 hover:bg-neutral-800/40 transition-all flex gap-4"
                      >
                        <div className="relative w-24 aspect-[2/3] rounded-xl overflow-hidden bg-neutral-900 border border-neutral-850 shadow-lg flex-shrink-0">
                          {movie.posterUrl ? (
                            <img src={movie.posterUrl} alt={movie.title || 'Movie'} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-neutral-700">
                              <Film className="w-8 h-8" />
                            </div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0 py-1 flex flex-col justify-between">
                          <div>
                            <h3 className="font-bold text-sm text-neutral-200 truncate group-hover:text-purple-400 transition-colors">{movie.title || 'Untitled'}</h3>
                            <div className="flex items-center gap-2 mt-1">
                              <span className="text-[10px] text-neutral-500 font-medium">{movie.year || 'N/A'}</span>
                              {movie.genre && (
                                <span className="text-[10px] text-purple-400/80 font-bold truncate max-w-[100px]">{movie.genre.split(',')[0]}</span>
                              )}
                            </div>
                          </div>
                          {movie.director && (
                            <div className="text-[10px] text-neutral-500 truncate">
                              <span className="font-bold uppercase tracking-tighter text-neutral-600 mr-1">Dir:</span> {movie.director}
                            </div>
                          )}
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              </section>
            )}
 
            {/* All Movies Grid */}
            <section>
              <div className="flex items-center gap-3 mb-6">
                <div className="p-2 bg-blue-600/20 rounded-lg">
                  <Library className="w-5 h-5 text-blue-400" />
                </div>
                <h2 className="text-xl font-bold text-white">
                  {searchQuery ? `Risultati per "${searchQuery}"` : selectedGenre !== 'All' ? `Cinema Genere: ${selectedGenre}` : 'Tutti i Film'}
                </h2>
              </div>

              {filteredMovies.length === 0 ? (
                <div className="p-12 text-center bg-neutral-900/10 border border-neutral-800/50 rounded-2xl">
                  <Film className="w-12 h-12 text-neutral-600 mx-auto mb-3 opacity-60" />
                  <p className="text-sm text-neutral-400">Nessun film corrisponde ai filtri impostati.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
                  {(filteredMovies || []).map((movie) => {
                    if (!movie) return null;
                    return (
                      <motion.div 
                        key={movie.id || `movie-${Math.random()}`}
                        layoutId={`movie-${movie.id}`}
                        onClick={() => setSelectedMovie(movie)}
                        className="group cursor-pointer bg-neutral-900/30 border border-neutral-800/40 rounded-2xl p-3 hover:bg-neutral-800/40 transition-all flex flex-col gap-3"
                      >
                        <div className="relative aspect-[16/9] rounded-xl overflow-hidden bg-neutral-900 border border-neutral-800 shadow-lg">
                          {movie.posterUrl ? (
                            <img src={movie.posterUrl} alt={movie.title || 'Movie'} className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" referrerPolicy="no-referrer" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-neutral-700">
                              <Film className="w-10 h-10" />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-end p-3">
                            <p className="text-[10px] text-neutral-300 line-clamp-2 leading-tight italic">
                              {movie.plot || 'Nessuna trama disponibile.'}
                            </p>
                          </div>
                        </div>
                        <div className="space-y-2">
                          <div className="flex justify-between items-start gap-2">
                            <h3 className="font-bold text-sm text-neutral-100 truncate group-hover:text-purple-400 transition-colors flex-1">{movie.title || 'Untitled'}</h3>
                            <span className="text-[10px] font-bold text-neutral-500 bg-neutral-800 px-1.5 py-0.5 rounded">{movie.year || 'N/A'}</span>
                          </div>
                          
                          <div className="flex flex-col gap-1">
                            {movie.genre && (
                              <div className="flex items-center gap-1.5">
                                <Film className="w-3 h-3 text-purple-500/70" />
                                <span className="text-[10px] text-neutral-400 truncate">{movie.genre}</span>
                              </div>
                            )}
                            {movie.director && (
                              <div className="flex items-center gap-1.5">
                                <Star className="w-3 h-3 text-yellow-500/70" />
                                <span className="text-[10px] text-neutral-400 truncate">Dir: {movie.director}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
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
              <div className="w-full h-48 md:h-64 relative bg-neutral-955 flex-shrink-0 overflow-hidden">
                {selectedMovie.fanartUrl ? (
                  <img src={selectedMovie.fanartUrl} alt="Backdrop" className="w-full h-full object-cover opacity-60" referrerPolicy="no-referrer" />
                ) : (
                  <div className="w-full h-full bg-gradient-to-r from-purple-900/40 via-neutral-950 to-indigo-900/40 opacity-70" />
                )}
                {/* Horizontal & Vertical Gradient Overlays */}
                <div className="absolute inset-0 bg-gradient-to-t from-neutral-950 via-neutral-900/30 to-transparent" />
                
                {/* Close Button Inside Backdrop */}
                <button 
                  type="button"
                  onClick={() => setSelectedMovie(null)}
                  className="absolute top-6 right-6 p-2 rounded-full bg-black/60 hover:bg-neutral-850 text-neutral-300 hover:text-white transition-all border border-neutral-800/80 shadow-lg z-10"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scrollable Layout Content */}
              <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6 min-h-0 relative z-10 -mt-20 md:-mt-[7rem]">
                <div className="flex flex-col md:flex-row gap-6 items-start">
                  {/* Floating Poster */}
                  <div className="w-40 md:w-52 shrink-0 aspect-[2/3] rounded-2xl overflow-hidden bg-neutral-950 border border-neutral-700 shadow-2xl relative z-20">
                    {selectedMovie.posterUrl ? (
                      <img src={selectedMovie.posterUrl} alt={selectedMovie.title} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-neutral-750 gap-2">
                        <Film className="w-12 h-12 text-neutral-600" />
                        <span className="text-[10px] text-neutral-600 font-bold uppercase">Nessuna locandina</span>
                      </div>
                    )}
                  </div>

                  {/* Primary Info */}
                  <div className="flex-1 space-y-3.5 min-w-0 pt-0 md:pt-[3rem]">
                    <div>
                      <h2 className="text-3xl md:text-4xl font-extrabold text-white tracking-tight leading-tight drop-shadow-md">
                        {selectedMovie.title}
                      </h2>
                      {selectedMovie.originalTitle && selectedMovie.originalTitle !== selectedMovie.title && (
                        <p className="text-xs text-neutral-450 font-medium">
                          Titolo originale: {selectedMovie.originalTitle}
                        </p>
                      )}
                      {selectedMovie.tagline && (
                        <p className="text-xs italic text-purple-400 font-bold mt-1 bg-purple-500/5 px-2.5 py-1 rounded inline-block border border-purple-500/10">
                          "{selectedMovie.tagline}"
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
                      {selectedMovie.genre && selectedMovie.genre.split(',').map((g, idx) => (
                        <span key={idx} className="text-[10px] font-bold text-neutral-300 bg-neutral-800 px-2 py-0.5 rounded-md border border-neutral-750">
                          {g.trim()}
                        </span>
                      ))}
                    </div>

                    {selectedMovie.plot && (
                      <p className="text-neutral-300 text-sm leading-relaxed max-w-2xl bg-neutral-950/40 p-4 rounded-xl border border-neutral-805">
                        {selectedMovie.plot}
                      </p>
                    )}

                    {/* Directing & Writing Teams */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-neutral-800/40">
                      {selectedMovie.director && (
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-black text-neutral-500 uppercase tracking-wider block">Regia</span>
                          <span className="text-xs text-neutral-200 font-bold">{selectedMovie.director}</span>
                        </div>
                      )}
                      {selectedMovie.screenwriters && (
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-black text-neutral-500 uppercase tracking-wider block">Sceneggiatura</span>
                          <span className="text-xs text-neutral-200 font-bold">{selectedMovie.screenwriters}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Cast and Actors Horizontally Scrolling list */}
                <div className="border-t border-neutral-800/60 pt-5">
                  <h3 className="text-xs font-black uppercase tracking-widest text-neutral-400 mb-3 flex items-center gap-1.5">
                    Cast & Attori Principali
                  </h3>
                  
                  {!selectedMovie.actors || selectedMovie.actors.length === 0 ? (
                    <p className="text-neutral-500 text-xs italic">La lista del cast non è registrata nel file .nfo. Usa la sezione "Edit Metadata" per cercarla con l'IA.</p>
                  ) : (
                    <div className="flex gap-4 overflow-x-auto pb-4 pr-2 scrollbar-thin scrollbar-thumb-neutral-800 scrollbar-track-transparent">
                      {selectedMovie.actors.map((actor, idx) => (
                        <div key={idx} className="flex gap-3 items-center p-2 bg-neutral-950/60 rounded-xl border border-neutral-800/80 shrink-0 min-w-[210px] max-w-[240px]">
                          {/* Face Avatar */}
                          <div className="w-12 h-12 rounded-full bg-neutral-800 border border-neutral-700 overflow-hidden shrink-0 flex items-center justify-center shadow-md">
                            {actor.thumb ? (
                              <img src={actor.thumb} alt={actor.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                            ) : (
                              <span className="text-xs text-neutral-500 font-extrabold uppercase">{actor.name.charAt(0)}</span>
                            )}
                          </div>

                          {/* Role names */}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-white truncate leading-tight">{actor.name}</p>
                            <p className="text-[10px] text-neutral-400 truncate mt-0.5">{actor.role || 'Nessun ruolo'}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Original File Info Footnote */}
                <div className="bg-neutral-950/40 p-3 rounded-lg border border-neutral-800/50 flex items-center justify-between text-[10px] text-neutral-500 font-mono mt-4">
                  <span className="truncate max-w-[70%]">File: {selectedMovie.videoFileName}</span>
                  <span className="shrink-0 bg-neutral-900 border border-neutral-800 px-2 py-0.5 rounded">
                    Codice ID: {selectedMovie.id.substring(0, 16)}...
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
