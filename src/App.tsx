import { useState } from 'react';
import { motion } from 'motion/react';
import { Film, Wand2, Library, ArrowRight, FileEdit, BookOpen } from 'lucide-react';
import MovieRenamer from './MovieRenamer';
import MetadataEditor from './MetadataEditor';
import MovieCatalog from './MovieCatalog';
import Manual from './Manual';
import { Logo } from './components/Logo';
import type { SharedLibrary, PendingEditTarget } from './lib/sharedLibrary';

export default function App() {
  const [view, setView] = useState<'home' | 'renamer' | 'catalog' | 'metadata' | 'manual'>('home');
  const [sharedLibrary, setSharedLibrary] = useState<SharedLibrary | null>(null);
  const [pendingEditTarget, setPendingEditTarget] = useState<PendingEditTarget | null>(null);

  const handleEditFromCatalog = (target: PendingEditTarget) => {
    setPendingEditTarget(target);
    setView('metadata');
  };

  if (view === 'renamer') {
    return (
      <MovieRenamer
        onBack={() => setView('home')}
        sharedLibrary={sharedLibrary}
        onLibraryChange={setSharedLibrary}
      />
    );
  }
  
  if (view === 'catalog') {
    return (
      <MovieCatalog
        onBack={() => setView('home')}
        sharedLibrary={sharedLibrary}
        onLibraryChange={setSharedLibrary}
        onEditMovie={handleEditFromCatalog}
      />
    );
  }
  
  if (view === 'metadata') {
    return (
      <MetadataEditor
        onBack={() => setView('home')}
        sharedLibrary={sharedLibrary}
        onLibraryChange={setSharedLibrary}
        pendingEditTarget={pendingEditTarget}
        onConsumeEditTarget={() => setPendingEditTarget(null)}
      />
    );
  }

  if (view === 'manual') {
    return <Manual onBack={() => setView('home')} />;
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-50 font-sans flex flex-col items-center justify-center p-6 relative overflow-hidden">
      {/* Background effects */}
      <div className="absolute top-0 left-1/4 w-96 h-96 bg-blue-600/20 rounded-full blur-[128px] pointer-events-none" />
      <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-purple-600/20 rounded-full blur-[128px] pointer-events-none" />

      {/* Manual Button (Top Right) */}
      <div className="absolute top-6 right-6 z-50">
        <button 
          onClick={() => setView('manual')}
          className="flex items-center gap-2 px-4 py-2 bg-neutral-900/80 hover:bg-neutral-800 border border-neutral-700 rounded-full text-sm font-medium text-neutral-300 hover:text-white transition-all shadow-lg"
        >
          <BookOpen className="w-4 h-4" />
          Manuale d'Uso
        </button>
      </div>

      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="z-10 w-full max-w-5xl mx-auto flex flex-col items-center"
      >
        {/* Logo Area */}
        <div className="mb-16 flex flex-col items-center">
          <div className="flex flex-col md:flex-row items-center justify-center gap-6 mb-6">
            <motion.div 
              initial={{ scale: 0.8, opacity: 0, rotate: -10 }}
              animate={{ scale: 1, opacity: 1, rotate: 0 }}
              transition={{ type: "spring", duration: 1 }}
              className="w-56 h-56 md:w-[250px] md:h-[250px] relative flex-shrink-0"
            >
              <Logo className="w-full h-full drop-shadow-[0_0_30px_rgba(255,0,128,0.3)]" />
            </motion.div>
            <div className="flex flex-col items-center md:items-start">
              <h1 className="text-5xl md:text-7xl font-extrabold tracking-tight bg-gradient-to-r from-white via-blue-100 to-indigo-300 bg-clip-text text-transparent text-center md:text-left drop-shadow-sm">
                AI Movie Studio
              </h1>
              <motion.div 
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.3 }}
                className="mt-3 px-4 py-1.5 rounded-full bg-neutral-900/80 border border-neutral-800 text-sm font-medium text-neutral-300 shadow-lg flex items-center gap-2"
              >
                <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                Progettato e sviluppato da <span className="text-white font-semibold">Fiore Luongo</span>
              </motion.div>
            </div>
          </div>
          <p className="text-neutral-400 text-lg md:text-xl text-center max-w-2xl leading-relaxed mt-4">
            La tua suite intelligente per la gestione cinematografica. Usa l'Intelligenza Artificiale per organizzare, rinominare e catalogare la tua libreria.
          </p>
        </div>

        {/* Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 w-full max-w-6xl">
          {/* Renamer Card */}
          <motion.button
            whileHover={{ scale: 1.02, y: -4 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setView('renamer')}
            className="group relative text-left bg-neutral-900/40 hover:bg-neutral-800/60 backdrop-blur-xl border border-neutral-800 hover:border-blue-500/50 p-8 rounded-3xl transition-all duration-300 overflow-hidden shadow-xl"
          >
            <div className="absolute inset-0 bg-gradient-to-br from-blue-500/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
            <div className="relative z-10">
              <div className="w-16 h-16 rounded-2xl bg-blue-500/10 flex items-center justify-center mb-6 border border-blue-500/20 group-hover:bg-blue-500/20 group-hover:border-blue-500/40 transition-all duration-300 shadow-[0_0_30px_rgba(59,130,246,0.1)]">
                <Wand2 className="w-8 h-8 text-blue-400" />
              </div>
              <h2 className="text-2xl font-bold text-white mb-3 flex items-center justify-between">
                Rinomina Film
                <ArrowRight className="w-6 h-6 text-neutral-600 group-hover:text-blue-400 transition-colors transform group-hover:translate-x-2" />
              </h2>
              <p className="text-neutral-400 leading-relaxed text-sm md:text-base">
                Pulisci e rinomina automaticamente i tuoi file video disordinati. Estrae titoli, anni, registi e metadati con precisione chirurgica grazie all'IA.
              </p>
            </div>
          </motion.button>

          {/* Catalog Card */}
          <motion.button
            whileHover={{ scale: 1.02, y: -4 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setView('catalog')}
            className="group relative text-left bg-neutral-900/40 hover:bg-neutral-800/60 backdrop-blur-xl border border-neutral-800 hover:border-purple-500/50 p-8 rounded-3xl transition-all duration-300 overflow-hidden shadow-xl"
          >
            <div className="absolute inset-0 bg-gradient-to-br from-purple-500/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
            <div className="relative z-10">
              <div className="w-16 h-16 rounded-2xl bg-purple-500/10 flex items-center justify-center mb-6 border border-purple-500/20 group-hover:bg-purple-500/20 group-hover:border-purple-500/40 transition-all duration-300 shadow-[0_0_30px_rgba(168,85,247,0.1)]">
                <Library className="w-8 h-8 text-purple-400" />
              </div>
              <h2 className="text-2xl font-bold text-white mb-3 flex items-center justify-between">
                Catalogo Film
                <ArrowRight className="w-6 h-6 text-neutral-600 group-hover:text-purple-400 transition-colors transform group-hover:translate-x-2" />
              </h2>
              <p className="text-neutral-400 leading-relaxed text-sm md:text-base">
                Esplora la tua collezione in una dashboard visiva in stile Netflix. Legge automaticamente i file .nfo e le locandine salvate sul tuo PC.
              </p>
            </div>
          </motion.button>

          {/* Metadata Card */}
          <motion.button
            whileHover={{ scale: 1.02, y: -4 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setView('metadata')}
            className="group relative text-left bg-neutral-900/40 hover:bg-neutral-800/60 backdrop-blur-xl border border-neutral-800 hover:border-emerald-500/50 p-8 rounded-3xl transition-all duration-300 overflow-hidden shadow-xl"
          >
            <div className="absolute inset-0 bg-gradient-to-br from-emerald-500/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
            <div className="relative z-10">
              <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 flex items-center justify-center mb-6 border border-emerald-500/20 group-hover:bg-emerald-500/20 group-hover:border-emerald-500/40 transition-all duration-300 shadow-[0_0_30px_rgba(16,185,129,0.1)]">
                <FileEdit className="w-8 h-8 text-emerald-400" />
              </div>
              <h2 className="text-2xl font-bold text-white mb-3 flex items-center justify-between">
                Modifica Metadati
                <ArrowRight className="w-6 h-6 text-neutral-600 group-hover:text-emerald-400 transition-colors transform group-hover:translate-x-2" />
              </h2>
              <p className="text-neutral-400 leading-relaxed text-sm md:text-base">
                Modifica e scrivi i metadati (titolo, anno, cover) per una compatibilità perfetta con i player come Kodi o Plex.
              </p>
            </div>
          </motion.button>
        </div>
      </motion.div>
    </div>
  );
}
