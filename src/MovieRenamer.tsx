import React, { useState, useRef, useEffect } from 'react';
import { FolderOpen, Sparkles, Download, CheckCircle2, FileVideo, AlertCircle, AlertTriangle, FileText, ChevronDown, ChevronUp, ArrowLeft, ShieldAlert, Search, CheckSquare, Square, Pencil, Check, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { jsPDF } from 'jspdf';
import { Logo } from './components/Logo';
import type { SharedLibrary } from './lib/sharedLibrary';

declare global {
  interface Window {
    showDirectoryPicker(options?: any): Promise<any>;
  }
}

interface FileData {
  originalName: string;
  relativePath: string;
  relativeDir: string;
  nameWithoutExt: string;
  extension: string;
  isAlreadyCorrect: boolean;
  fileHandle?: any;
}

interface AnalyzedFile {
  originalName: string;
  relativePath: string;
  relativeDir: string;
  cleanTitle: string;
  year: string;
  originalTitle?: string;
  director?: string;
  actors?: string[];
  edition?: string;
  extension: string;
  proposedName: string;
  selected: boolean;
  isAlreadyCorrect: boolean;
  hasConflict?: boolean;
}

const VIDEO_EXTENSIONS = [
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v', 
  '.ts', '.m2ts', '.vob', '.3gp', '.mpg', '.mpeg', '.divx', '.xvid', '.asf', '.rmvb',
  '.iso', '.m2t', '.m1v', '.m2v', '.mp2', '.mpeg4', '.div', '.ogm', '.ogv', '.qt',
  '.rm', '.m4p', '.m4b', '.m4r', '.f4v', '.f4p', '.f4a', '.f4b',
  '.3g2', '.mod', '.tod', '.vro', '.dvr-ms', '.amv', '.mjp', '.mjpeg'
];
const CORRECT_PATTERN = /^.+ \(\d{4}\)$/;
const DIRTY_PATTERN = /(1080p|720p|2160p|4k|bluray|bdrip|brrip|dvdrip|web-dl|webrip|x264|h264|hevc|x265|ita|eng|dts|ac3|aac|multisub|remux|xvid|divx|h265|h.264|h.265|10bit|hdr|dovi|vision|atvp|amzn|netflix|nf|dnp|dsnp|cyber|iamable|juggs|rarbg|ettv|tpx|tgx|psa|qxr|yify|yts|evans|galaxy|mkv|mp4|avi)/i;

interface MovieRenamerProps {
  onBack: () => void;
  sharedLibrary: SharedLibrary | null;
  onLibraryChange: (lib: SharedLibrary) => void;
}

const stripZeroWidth = (str: string) => str.replace(/[\u200B-\u200D\uFEFF]/g, '');

export default function MovieRenamer({ onBack, sharedLibrary, onLibraryChange }: MovieRenamerProps) {
  const [files, setFiles] = useState<FileData[]>([]);
  const [, setDirHandle] = useState<any>(null);
  const [analyzedFiles, setAnalyzedFiles] = useState<AnalyzedFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isSecurityError, setIsSecurityError] = useState(false);
  const [isIframe, setIsIframe] = useState(false);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [filterType, setFilterType] = useState<'all' | 'to_rename' | 'correct' | 'problematic'>('all');
  const [scriptTypeToGenerate, setScriptTypeToGenerate] = useState<'windows' | 'mac' | null>(null);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [selectedYear, setSelectedYear] = useState<string>('Tutti');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editYear, setEditYear] = useState('');
  const [folderName, setFolderName] = useState(sharedLibrary?.folderName || '');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadedFromSharedRef = useRef(false);

  const toggleRowExpansion = (originalName: string) => {
    setExpandedRows(prev => ({
      ...prev,
      [originalName]: !prev[originalName]
    }));
  };

  useEffect(() => {
    setIsIframe(window.self !== window.top);
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const scanDirectoryForVideos = async (dirHandle: any, path = '', depth = 0): Promise<FileData[]> => {
    if (depth > 12) return []; // Profondità aumentata per librerie complesse
    let foundFiles: FileData[] = [];
    const IGNORED_DIRS = ['.git', '.trashes', 'system volume information', 'node_modules', '$recycle.bin', 'metadata', 'backups'];
    let iterations = 0;
    
    try {
      for await (const entry of dirHandle.values()) {
        iterations++;
        if (iterations % 100 === 0) await new Promise(resolve => setTimeout(resolve, 0)); // Yield to UI
        
        if (entry.kind === 'directory') {
          const lowerName = entry.name.toLowerCase();
          if (entry.name.startsWith('.') || IGNORED_DIRS.includes(lowerName)) continue;
          
          const subFiles = await scanDirectoryForVideos(entry, path + entry.name + '/', depth + 1);
          foundFiles = foundFiles.concat(subFiles);
        } else if (entry.kind === 'file') {
          const name = entry.name as string;
          const lowerName = name.toLowerCase();
          const hasVideoExt = VIDEO_EXTENSIONS.some(ext => lowerName.endsWith(ext));
          const looksLikeMovie = DIRTY_PATTERN.test(lowerName) && !lowerName.endsWith('.txt') && !lowerName.endsWith('.nfo') && !lowerName.endsWith('.jpg') && !lowerName.endsWith('.srt');
          
          if (hasVideoExt || looksLikeMovie) {
            const lastDotIndex = name.lastIndexOf('.');
            const nameWithoutExt = lastDotIndex !== -1 ? name.substring(0, lastDotIndex) : name;
            const extension = lastDotIndex !== -1 ? name.substring(lastDotIndex) : '';
            const isAlreadyCorrect = CORRECT_PATTERN.test(nameWithoutExt) && !DIRTY_PATTERN.test(nameWithoutExt);
            
            foundFiles.push({
              originalName: name,
              relativePath: path + name,
              relativeDir: path,
              nameWithoutExt,
              extension,
              isAlreadyCorrect,
              fileHandle: entry
            });
          }
        }
      }
    } catch (e) {
      console.error("Error scanning directory:", e);
    }
    return foundFiles;
  };

  const parseFileListToFileData = (fileList: File[], rootNameOverride?: string) => {
    const foundFiles: FileData[] = [];
    let rootFolderName = rootNameOverride || 'Cartella selezionata';

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      const name = file.name;
      const lowerName = name.toLowerCase();
      const rawPath = ((file as any).webkitRelativePath || '').replace(/\\/g, '/');

      let path = rawPath;
      const firstSlash = rawPath.indexOf('/');
      if (firstSlash !== -1) {
        if (i === 0 && !rootNameOverride) {
          rootFolderName = rawPath.substring(0, firstSlash) || rootFolderName;
        }
        path = rawPath.substring(firstSlash + 1);
      }

      const hasVideoExt = VIDEO_EXTENSIONS.some(ext => lowerName.endsWith(ext));
      const looksLikeMovie = DIRTY_PATTERN.test(lowerName) && !lowerName.endsWith('.txt') && !lowerName.endsWith('.nfo') && !lowerName.endsWith('.jpg') && !lowerName.endsWith('.srt');

      if (hasVideoExt || looksLikeMovie) {
        const lastDotIndex = name.lastIndexOf('.');
        const nameWithoutExt = lastDotIndex !== -1 ? name.substring(0, lastDotIndex) : name;
        const extension = lastDotIndex !== -1 ? name.substring(lastDotIndex) : '';
        const cleanedCheck = stripZeroWidth(nameWithoutExt);
        const isAlreadyCorrect = CORRECT_PATTERN.test(cleanedCheck) && !DIRTY_PATTERN.test(cleanedCheck);

        let relativeDir = '';
        const lastSlash = path.lastIndexOf('/');
        if (lastSlash !== -1) {
          relativeDir = path.substring(0, lastSlash);
        }

        foundFiles.push({
          originalName: name,
          relativePath: path || name,
          relativeDir,
          nameWithoutExt,
          extension,
          isAlreadyCorrect
        });
      }
    }

    return { foundFiles, rootFolderName };
  };

  useEffect(() => {
    if (loadedFromSharedRef.current || !sharedLibrary) return;
    loadedFromSharedRef.current = true;

    const loadShared = async () => {
      if (sharedLibrary.dirHandle) {
        setDirHandle(sharedLibrary.dirHandle);
        setFolderName(sharedLibrary.folderName);
        setLoading(true);
        setError('');
        const videoFiles = await scanDirectoryForVideos(sharedLibrary.dirHandle);
        setFiles(videoFiles);
        setAnalyzedFiles([]);
        setLoading(false);
        if (videoFiles.length === 0) {
          setError("Nessun file video trovato in questa cartella o nelle sue sottocartelle.");
        }
      } else if (sharedLibrary.fileList && sharedLibrary.fileList.length > 0) {
        setLoading(true);
        setError('');
        const { foundFiles, rootFolderName } = parseFileListToFileData(
          sharedLibrary.fileList,
          sharedLibrary.folderName
        );
        setFolderName(rootFolderName);
        setFiles(foundFiles);
        setAnalyzedFiles([]);
        setLoading(false);
        if (foundFiles.length === 0) {
          setError("Nessun file video trovato nella cartella selezionata.");
        }
      }
    };

    loadShared();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedLibrary]);

  const handleFolderSelect = async () => {
    if (isIframe || !window.showDirectoryPicker) {
      fileInputRef.current?.click();
      return;
    }

    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      const selectedName = handle.name || 'Cartella selezionata';
      setDirHandle(handle);
      setFolderName(selectedName);
      onLibraryChange({ folderName: selectedName, dirHandle: handle, fileList: null });

      setLoading(true);
      setError('');
      setIsSecurityError(false);
      const videoFiles = await scanDirectoryForVideos(handle);
      setLoading(false);

      setFiles(videoFiles);
      setAnalyzedFiles([]);

      if (videoFiles.length === 0) {
        setError("Nessun file video trovato in questa cartella o nelle sue sottocartelle.");
      }
    } catch (err: any) {
      setLoading(false);
      console.error("Errore selezione cartella:", err);
      if (err.name === 'SecurityError' || err.message?.includes('Cross origin sub frames')) {
        fileInputRef.current?.click();
      } else if (err.name !== 'AbortError') {
        setError(`Errore durante la selezione: ${err.message || 'Impossibile accedere alla cartella'}. Assicurati di non selezionare un'intera unità di sistema (es. C:).`);
      }
    }
  };

  const handleManualFileSelection = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const filesArray: File[] = Array.from(fileList as FileList);
    e.target.value = '';

    setLoading(true);
    setError('');
    setDirHandle(null);

    const { foundFiles, rootFolderName } = parseFileListToFileData(filesArray);
    setFolderName(rootFolderName);
    onLibraryChange({ folderName: rootFolderName, dirHandle: null, fileList: filesArray });

    setFiles(foundFiles);
    setAnalyzedFiles([]);
    setLoading(false);

    if (foundFiles.length === 0) {
      setError("Nessun file video trovato nella cartella selezionata.");
    }
  };

  const analyzeFiles = async (specificFiles?: FileData[]) => {
    const filesToAnalyze = specificFiles || files.filter(f => !f.isAlreadyCorrect);
    if (filesToAnalyze.length === 0) return;
    
    let aiData: any[] = [];

    setLoading(true);
    setError('');

    try {
      const fileNames = filesToAnalyze.map(f => f.originalName);
      const response = await fetch('/api/gemini/rename-analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileNames,
          retryHarder: Boolean(specificFiles)
        })
      });

      const parsed = await response.json();
      if (!response.ok) {
        setError(parsed?.error || "Errore sconosciuto durante l'analisi. Riprova tra poco.");
        setLoading(false);
        return;
      }

      if (!parsed.results || !Array.isArray(parsed.results)) {
        setError("L'Intelligenza Artificiale ha restituito dati in un formato non leggibile. Prova a riavviare l'analisi o a selezionare meno file alla volta.");
        setLoading(false);
        return;
      }

      aiData = parsed.results;
    } catch (err: any) {
      console.error("API Error:", err);
      const errorMessage = err?.message?.toLowerCase().includes('fetch') || err?.message?.toLowerCase().includes('network')
        ? "Errore di rete. Controlla la tua connessione internet e riprova."
        : (err?.message ? `Errore durante l'analisi: ${err.message}` : "Errore sconosciuto durante l'analisi. Riprova tra poco.");

      setError(errorMessage);
      setLoading(false);
      return;
    }

    setAnalyzedFiles(prev => {
      const baseFiles = specificFiles ? prev : files.map(file => {
        if (file.isAlreadyCorrect) {
          return {
            originalName: file.originalName,
            relativePath: file.relativePath,
            relativeDir: file.relativeDir,
            cleanTitle: file.nameWithoutExt.replace(/ \(\d{4}\)$/, ''),
            year: file.nameWithoutExt.match(/\((\d{4})\)$/)?.[1] || '',
            originalTitle: '',
            director: '',
            actors: [],
            edition: '',
            extension: file.extension,
            proposedName: file.originalName,
            selected: false,
            isAlreadyCorrect: true
          };
        }
        return {
          originalName: file.originalName,
          relativePath: file.relativePath,
          relativeDir: file.relativeDir,
          cleanTitle: file.nameWithoutExt,
          year: '',
          originalTitle: '',
          director: '',
          actors: [],
          edition: '',
          extension: file.extension,
          proposedName: file.originalName,
          selected: false,
          isAlreadyCorrect: false
        };
      });

      const merged = baseFiles.map(file => {
        if (file.isAlreadyCorrect) return file;
        
        const data = aiData.find((d: any) => d.originalName === file.originalName);
        if (!data && specificFiles) return file; // Keep existing if not re-analyzed

        const cleanTitle = stripZeroWidth((data?.cleanTitle || file.cleanTitle).replace(/[\n\r]/g, ' '));
        const yearData = stripZeroWidth((data?.year || '').replace(/[\n\r]/g, ' ')).trim();
        const year = yearData ? ` (${yearData})` : '';
        const originalTitle = stripZeroWidth((data?.originalTitle || '').replace(/[\n\r]/g, ' ')).trim();
        const director = stripZeroWidth((data?.director || '').replace(/[\n\r]/g, ' ')).trim();
        const actors = Array.isArray(data?.actors) ? data.actors.map((a: string) => stripZeroWidth(a.replace(/[\n\r]/g, ' ')).trim()).filter(Boolean) : [];
        const edition = stripZeroWidth((data?.edition || '').replace(/[\n\r]/g, ' ')).trim();
        
        const safeTitle = cleanTitle.replace(/[<>:"/\\|?*]+/g, '').replace(/\s+/g, ' ').trim();
        const proposedName = `${safeTitle}${year}${file.extension}`;
        
        return {
          ...file,
          cleanTitle: safeTitle,
          year: yearData,
          originalTitle,
          director,
          actors,
          edition,
          proposedName: proposedName,
          selected: proposedName !== file.originalName,
        };
      });
      
      const finalMerged = merged.map(file => {
        const hasConflict = file.originalName !== file.proposedName && 
          merged.some(other => other.originalName !== file.originalName && other.originalName === file.proposedName);
        return {
          ...file,
          hasConflict,
          selected: hasConflict ? false : file.selected
        };
      });

      return finalMerged;
    });
    
    setLoading(false);
  };

  const reanalyzeProblematicFiles = () => {
    const problematicFiles = analyzedFiles
      .filter(f => (!f.isAlreadyCorrect && f.originalName === f.proposedName) || f.hasConflict)
      .map(f => files.find(orig => orig.originalName === f.originalName))
      .filter(Boolean) as FileData[];
      
    if (problematicFiles.length > 0) {
      analyzeFiles(problematicFiles);
    }
  };

  const toggleSelection = (originalName: string) => {
    setAnalyzedFiles(prev => prev.map(f => 
      f.originalName === originalName ? { ...f, selected: !f.selected } : f
    ));
  };

  const startInlineEdit = (file: AnalyzedFile) => {
    setEditingKey(file.originalName);
    setEditTitle(file.cleanTitle);
    setEditYear(getYearString(file.year));
  };

  const cancelInlineEdit = () => {
    setEditingKey(null);
    setEditTitle('');
    setEditYear('');
  };

  const saveInlineEdit = (originalName: string) => {
    const safeTitle = stripZeroWidth(editTitle)
      .replace(/[<>:"/\\|?*\n\r]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const safeYear = stripZeroWidth(editYear).replace(/[^\d]/g, '').slice(0, 4);

    if (!safeTitle) return;

    setAnalyzedFiles(prev => {
      const updated = prev.map(f => {
        if (f.originalName !== originalName) return f;
        const proposedName = `${safeTitle}${safeYear ? ` (${safeYear})` : ''}${f.extension}`;
        const isAlreadyCorrect = proposedName === f.originalName && CORRECT_PATTERN.test(`${safeTitle}${safeYear ? ` (${safeYear})` : ''}`);
        return {
          ...f,
          cleanTitle: safeTitle,
          year: safeYear,
          proposedName,
          isAlreadyCorrect,
          selected: proposedName !== f.originalName
        };
      });

      return updated.map(file => {
        const collidesWithExisting =
          file.originalName !== file.proposedName &&
          updated.some(other => other.originalName !== file.originalName && other.originalName === file.proposedName);
        const collidesWithProposed =
          file.originalName !== file.proposedName &&
          updated.some(
            other =>
              other.originalName !== file.originalName &&
              other.relativeDir === file.relativeDir &&
              other.proposedName === file.proposedName
          );
        const hasConflict = collidesWithExisting || collidesWithProposed;
        return {
          ...file,
          hasConflict,
          selected: hasConflict ? false : file.selected
        };
      });
    });

    setEditingKey(null);
    setEditTitle('');
    setEditYear('');
  };

  const generateScript = (os: 'windows' | 'mac') => {
    const selected = analyzedFiles.filter(f => f.selected);
    if (selected.length === 0) return;

    let scriptContent = '';
    let filename = '';

    if (os === 'windows') {
      scriptContent = '@echo off\r\nchcp 65001 > nul\r\n';
      scriptContent += 'cd /d "%~dp0"\r\n\r\n';
      scriptContent += 'echo =========================================\r\n';
      scriptContent += 'echo Inizio rinominazione dei file video...\r\n';
      scriptContent += 'echo =========================================\r\n\r\n';

      selected.forEach(f => {
        const safeOrig = f.relativePath.replace(/[\n\r]/g, '').replace(/\//g, '\\');
        const safeProp = f.proposedName.replace(/[\n\r]/g, '');
        
        scriptContent += `echo Rinomino: "${safeOrig}" -^> "${safeProp}"\r\n`;
        scriptContent += `if exist "${safeOrig}" (\r\n`;
        scriptContent += `    ren "${safeOrig}" "${safeProp}"\r\n`;
        scriptContent += `    if errorlevel 1 (\r\n`;
        scriptContent += `        echo [ERRORE] Impossibile rinominare il file.\r\n`;
        scriptContent += `    ) else (\r\n`;
        scriptContent += `        echo [OK] Rinominato con successo.\r\n`;
        scriptContent += `    )\r\n`;
        scriptContent += `) else (\r\n`;
        scriptContent += `    echo [ATTENZIONE] File non trovato. Assicurati che lo script sia nella cartella corretta.\r\n`;
        scriptContent += `)\r\n`;
        scriptContent += `echo.\r\n`;
      });
      scriptContent += '\r\necho =========================================\r\n';
      scriptContent += 'echo Rinominazione completata!\r\n';
      scriptContent += 'echo =========================================\r\n';
      scriptContent += 'pause\r\n';
      filename = 'rinomina_film.bat';
    } else {
      scriptContent = '#!/bin/bash\n';
      scriptContent += 'cd "$(dirname "$0")"\n\n';
      scriptContent += 'echo "========================================="\n';
      scriptContent += 'echo "Inizio rinominazione dei file video..."\n';
      scriptContent += 'echo "========================================="\n\n';

      selected.forEach(f => {
        const safeOrig = f.relativePath.replace(/[\n\r]/g, '');
        const safeProp = f.proposedName.replace(/[\n\r]/g, '');
        const dirPrefix = f.relativeDir ? f.relativeDir + '/' : '';
        
        scriptContent += `echo 'Rinomino: "${safeOrig}" -> "${safeProp}"'\n`;
        scriptContent += `if [ -f "${safeOrig}" ]; then\n`;
        scriptContent += `    mv "${safeOrig}" "${dirPrefix}${safeProp}"\n`;
        scriptContent += `    if [ $? -eq 0 ]; then\n`;
        scriptContent += `        echo "[OK] Rinominato con successo."\n`;
        scriptContent += `    else\n`;
        scriptContent += `        echo "[ERRORE] Impossibile rinominare il file."\n`;
        scriptContent += `    fi\n`;
        scriptContent += `else\n`;
        scriptContent += `    echo "[ATTENZIONE] File non trovato. Assicurati che lo script sia nella cartella corretta."\n`;
        scriptContent += `fi\n`;
        scriptContent += `echo ""\n`;
      });
      scriptContent += '\necho "========================================="\n';
      scriptContent += 'echo "Rinominazione completata!"\n';
      scriptContent += 'echo "========================================="\n';
      filename = 'rinomina_film.sh';
    }

    const blobContent = os === 'windows' ? '\uFEFF' + scriptContent : scriptContent;
    const blob = new Blob([blobContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadClick = (os: 'windows' | 'mac') => {
    setScriptTypeToGenerate(os);
    setShowConfirmDialog(true);
  };

  const confirmGenerateScript = () => {
    if (scriptTypeToGenerate) {
      generateScript(scriptTypeToGenerate);
    }
    setShowConfirmDialog(false);
    setScriptTypeToGenerate(null);
  };

  const cancelGenerateScript = () => {
    setShowConfirmDialog(false);
    setScriptTypeToGenerate(null);
  };

  const generateInstructionsPDF = () => {
    const doc = new jsPDF();
    
    // Configurazione font e colori
    doc.setFont("helvetica", "bold");
    doc.setFontSize(22);
    doc.setTextColor(41, 128, 185);
    doc.text("AI Luongo Movie Renamer", 20, 20);
    
    doc.setFontSize(16);
    doc.setTextColor(44, 62, 80);
    doc.text("Guida all'Installazione Locale", 20, 30);
    
    doc.setFont("helvetica", "normal");
    doc.setFontSize(12);
    doc.setTextColor(0, 0, 0);
    
    let y = 45;
    const lineHeight = 7;
    
    const addLine = (text: string, isBold = false) => {
      if (isBold) doc.setFont("helvetica", "bold");
      else doc.setFont("helvetica", "normal");
      
      const lines = doc.splitTextToSize(text, 170);
      doc.text(lines, 20, y);
      y += lines.length * lineHeight;
    };

    addLine("Questa guida ti spieghera' come far funzionare l'applicazione sul tuo computer locale.", false);
    y += 5;
    
    addLine("1. Prerequisiti", true);
    addLine("- Node.js: Assicurati di aver installato Node.js (scaricabile da nodejs.org).");
    addLine("- Chiave API Gemini: Devi avere una chiave API valida di Google Gemini.");
    y += 5;

    addLine("2. Download del Progetto", true);
    addLine("- Clicca sull'icona dell'ingranaggio (Impostazioni) in alto a destra in AI Studio.");
    addLine("- Seleziona 'Esporta progetto' e scarica il file ZIP.");
    addLine("- Estrai il file ZIP in una cartella sul tuo computer.");
    y += 5;

    addLine("3. Installazione", true);
    addLine("- Apri il Terminale (o Prompt dei comandi) e naviga nella cartella estratta.");
    addLine("- Esegui il comando:  npm install");
    addLine("  (Questo scarichera' tutte le librerie necessarie).");
    y += 5;

    addLine("4. Configurazione della Chiave API", true);
    addLine("- Nella cartella del progetto, trova il file chiamato '.env.example'.");
    addLine("- Rinominalo in '.env' (senza .example).");
    addLine("- Apri il file .env con un editor di testo e inserisci la tua chiave API:");
    addLine('  GEMINI_API_KEY="INSERISCI_QUI_LA_TUA_CHIAVE"');
    y += 5;

    addLine("5. Avvio dell'Applicazione", true);
    addLine("- Nel terminale, esegui il comando:  npm run dev");
    addLine("- Il terminale mostrera' un indirizzo locale (solitamente http://localhost:3000).");
    addLine("- Apri quell'indirizzo nel tuo browser web.");
    y += 5;

    addLine("Fatto! Ora puoi usare AI Luongo Movie Renamer direttamente dal tuo PC.", true);

    doc.save("Istruzioni_Locali_Movie_Renamer.pdf");
  };

  const unmodifiedCount = (analyzedFiles || []).filter(f => f && !f.isAlreadyCorrect && f.originalName === f.proposedName).length;
  const conflictCount = (analyzedFiles || []).filter(f => f && f.hasConflict).length;
  const selectedCount = (analyzedFiles || []).filter(f => f && f.selected).length;

  const getYearString = (yearField: string) => yearField.replace(/[() ]/g, '');
  const availableYears = Array.from(new Set(analyzedFiles.map(f => getYearString(f.year)).filter(Boolean))).sort().reverse();
  
  const filteredFiles = (analyzedFiles || []).filter(f => {
    if (!f) return false;
    let statusMatch = true;
    if (filterType === 'problematic') {
      statusMatch = (!f.isAlreadyCorrect && f.originalName === f.proposedName) || !!f.hasConflict;
    } else if (filterType === 'to_rename') {
      statusMatch = !f.isAlreadyCorrect && f.originalName !== f.proposedName && !f.hasConflict;
    } else if (filterType === 'correct') {
      statusMatch = f.isAlreadyCorrect;
    }

    if (!statusMatch) return false;
    
    const fileYear = getYearString(f.year || '');
    const yearMatch = selectedYear === 'Tutti' || fileYear === selectedYear;
    if (!yearMatch) return false;

    if (!searchQuery || searchQuery.trim() === '') return true;
    const searchLower = searchQuery.toLowerCase();
    
    // Safety check for all fields
    const oName = (f.originalName || '').toLowerCase();
    const pName = (f.proposedName || '').toLowerCase();
    const oTitle = (f.originalTitle || '').toLowerCase();
    const dir = (f.director || '').toLowerCase();
    const act = Array.isArray(f.actors) ? f.actors.join(' ').toLowerCase() : '';

    return oName.includes(searchLower) || 
           pName.includes(searchLower) ||
           oTitle.includes(searchLower) ||
           dir.includes(searchLower) ||
           act.includes(searchLower);
  });

  const toggleAllSelection = () => {
    const allSelected = filteredFiles.every(f => f.selected || f.isAlreadyCorrect || f.originalName === f.proposedName || f.hasConflict);
    const targetValue = !allSelected;
    
    setAnalyzedFiles(prev => prev.map(f => {
      const isVisible = filteredFiles.some(ff => ff.originalName === f.originalName);
      const canBeSelected = !f.isAlreadyCorrect && f.originalName !== f.proposedName && !f.hasConflict;
      
      if (isVisible && canBeSelected) {
        return { ...f, selected: targetValue };
      }
      return f;
    }));
  };

  const timeString = currentTime.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dateString = currentTime.toLocaleDateString('it-IT', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-50 font-sans selection:bg-neutral-800 pt-24 pb-12 px-6 md:pt-28 md:pb-16 md:px-12 overflow-x-hidden">
      {isIframe && (
        <div className="mb-8 bg-gradient-to-r from-blue-600/20 to-purple-600/20 border border-blue-500/50 text-white p-6 rounded-2xl shadow-2xl backdrop-blur-sm flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-blue-500 rounded-2xl shadow-lg shadow-blue-500/40">
              <ShieldAlert className="w-8 h-8 text-white" />
            </div>
            <div>
              <h3 className="text-xl font-bold">Sblocca Funzionalità Complete</h3>
              <p className="text-sm text-neutral-300">Per motivi di sicurezza del browser, l'accesso ai file locali è possibile solo aprendo l'app in una nuova scheda.</p>
            </div>
          </div>
          <button 
            onClick={() => window.open(window.location.href, '_blank')}
            className="w-full md:w-auto px-8 py-4 bg-white text-blue-600 hover:bg-neutral-100 rounded-xl font-black text-lg transition-all transform hover:scale-105 active:scale-95 shadow-xl"
          >
            APRI IN NUOVA SCHEDA
          </button>
        </div>
      )}
      {/* Top Bar */}
      <div className="fixed top-0 left-0 right-0 min-h-12 py-1 bg-neutral-950/80 backdrop-blur-xl border-b border-neutral-800/60 z-50 flex items-center justify-between px-4 md:px-8 shadow-2xl">
        <div className="flex items-center gap-3">
          <button 
            onClick={onBack}
            className="p-2 -ml-2 hover:bg-neutral-800 rounded-xl text-neutral-400 hover:text-white transition-colors"
            title="Torna alla Home"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="w-12 h-12 flex items-center justify-center">
            <Logo className="w-full h-full drop-shadow-[0_0_12px_rgba(255,0,128,0.25)]" />
          </div>
          <h1 className="font-bold text-base md:text-lg tracking-tight bg-gradient-to-r from-white via-blue-100 to-blue-400 bg-clip-text text-transparent">
            AI Luongo Movie Renamer
          </h1>
        </div>
        <div className="flex items-center gap-4">
          <button 
            onClick={generateInstructionsPDF}
            className="hidden sm:flex items-center gap-2 text-neutral-400 hover:text-white bg-neutral-900/50 hover:bg-neutral-800 border border-neutral-800 px-3 py-1.5 rounded-xl transition-colors text-sm font-medium"
            title="Scarica istruzioni per l'uso locale"
          >
            <FileText className="w-4 h-4" />
            <span className="hidden md:inline">Istruzioni Locali</span>
          </button>
          <span className="hidden lg:block text-neutral-400 text-sm capitalize">{dateString}</span>
          <div className="bg-black/50 border border-neutral-800 px-3 md:px-4 py-1.5 rounded-xl flex items-center gap-2 shadow-inner">
            <div className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
            <span className="font-mono text-blue-400 font-bold tracking-widest text-sm md:text-base">{timeString}</span>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto space-y-12">
        
        {/* Header */}
        <header className="text-center space-y-4">
          <div className="space-y-2">
            <h2 className="text-4xl md:text-5xl font-bold tracking-tight">
              Rinomina <span className="text-blue-500">Film</span>
            </h2>
            <p className="text-sm font-medium text-neutral-500 uppercase tracking-widest">
              Progettato e sviluppato da Fiore Luongo
            </p>
          </div>
          <p className="text-neutral-400 text-lg max-w-2xl mx-auto">
            Seleziona la tua cartella dei film. L&apos;Intelligenza Artificiale verificherà i titoli e gli anni online e genererà uno script sicuro per rinominarli.
          </p>
        </header>

        {/* Step 1: Select Folder */}
        <section className="bg-neutral-900/50 border border-neutral-800 rounded-3xl p-8 text-center">
          <input
            type="file"
            // @ts-ignore - webkitdirectory is non-standard but widely supported
            webkitdirectory="true"
            directory="true"
            multiple
            className="hidden"
            ref={fileInputRef}
            onChange={handleManualFileSelection}
          />
          <button
            onClick={handleFolderSelect}
            className="inline-flex items-center gap-3 bg-white text-black px-8 py-4 rounded-full font-semibold text-lg hover:bg-neutral-200 transition-colors"
          >
            <FolderOpen className="w-6 h-6" />
            {folderName ? `Cambia Cartella (${folderName})` : 'Seleziona Cartella Film'}
          </button>
          
          {files.length > 0 && analyzedFiles.length === 0 && (
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-8 space-y-6"
            >
              <div className="text-neutral-400 max-w-3xl mx-auto">
                <div className="flex items-center justify-center gap-4 md:gap-6 mb-6">
                  <div className="bg-neutral-900 px-6 py-3 rounded-2xl border border-neutral-800 flex-1">
                    <span className="block text-2xl font-bold text-white">{files.length}</span>
                    <span className="text-xs uppercase tracking-wider text-neutral-500">Totali</span>
                  </div>
                  <div className="bg-blue-950/30 px-6 py-3 rounded-2xl border border-blue-900/50 flex-1">
                    <span className="block text-2xl font-bold text-blue-400">{files.filter(f => !f.isAlreadyCorrect).length}</span>
                    <span className="text-xs uppercase tracking-wider text-blue-500">Da Rinominare</span>
                  </div>
                  <div className="bg-green-950/30 px-6 py-3 rounded-2xl border border-green-900/50 flex-1">
                    <span className="block text-2xl font-bold text-green-400">{files.filter(f => f.isAlreadyCorrect).length}</span>
                    <span className="text-xs uppercase tracking-wider text-green-500">Già Corretti</span>
                  </div>
                </div>

                <div className="max-h-64 overflow-y-auto bg-neutral-950/50 rounded-xl border border-neutral-800 p-4 text-left text-sm font-mono space-y-2 mb-6 shadow-inner">
                  {files.slice(0, 200).map((f, i) => (
                    <div key={i} className="flex items-center justify-between gap-4 p-2 rounded-lg hover:bg-neutral-900/50 transition-colors">
                      <div className="truncate text-neutral-300 flex items-center gap-3">
                        <FileVideo className="w-4 h-4 text-neutral-500 flex-shrink-0" />
                        <span className="truncate">{f.originalName}</span>
                      </div>
                      {f.isAlreadyCorrect ? (
                        <span className="flex items-center gap-1.5 text-green-400 bg-green-400/10 px-2.5 py-1 rounded-md text-xs font-sans font-medium flex-shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" /> OK
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5 text-blue-400 bg-blue-400/10 px-2.5 py-1 rounded-md text-xs font-sans font-medium flex-shrink-0">
                          <AlertTriangle className="w-3.5 h-3.5" /> Da elaborare
                        </span>
                      )}
                    </div>
                  ))}
                  {files.length > 200 && (
                    <div className="p-3 text-center text-neutral-500 italic text-xs border-t border-neutral-800/50">
                      E altri {files.length - 200} file trovati...
                    </div>
                  )}
                </div>
              </div>
              <button
                onClick={() => analyzeFiles()}
                disabled={loading || files.filter(f => !f.isAlreadyCorrect).length === 0}
                className="inline-flex items-center gap-2 bg-blue-600 text-white px-6 py-3 rounded-full font-medium hover:bg-blue-700 transition-colors disabled:opacity-50"
              >
                {loading ? (
                  <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1, ease: "linear" }}>
                    <Sparkles className="w-5 h-5" />
                  </motion.div>
                ) : (
                  <Sparkles className="w-5 h-5" />
                )}
                {loading ? 'Analisi in corso...' : files.filter(f => !f.isAlreadyCorrect).length === 0 ? 'Tutti i file sono già corretti' : 'Analizza file da rinominare'}
              </button>
            </motion.div>
          )}
        </section>

        {/* Error Message */}
        <AnimatePresence>
          {error && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className={`${isSecurityError ? 'bg-purple-900/40 border-purple-500/50' : 'bg-red-950/30 border-red-900/50'} border text-white p-6 rounded-2xl flex flex-col md:flex-row items-center gap-6 mb-6 shadow-2xl`}
            >
              <div className="flex items-center gap-4 flex-1">
                <AlertCircle className={`w-8 h-8 flex-shrink-0 ${isSecurityError ? 'text-purple-400' : 'text-red-400'}`} />
                <div>
                  <p className="font-bold text-lg">{isSecurityError ? 'Funzione Bloccata dall\'Anteprima' : 'Errore'}</p>
                  <p className="text-sm text-neutral-300">{error}</p>
                </div>
              </div>
              {isSecurityError && (
                <button 
                  onClick={() => window.open(window.location.href, '_blank')}
                  className="w-full md:w-auto px-6 py-3 bg-purple-600 hover:bg-purple-500 text-white rounded-xl font-bold transition-all shadow-lg shadow-purple-500/30 whitespace-nowrap"
                >
                  SBLOCCA ORA
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Step 2: Review and Download */}
        {analyzedFiles.length > 0 && (
          <motion.section
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-8"
          >
            <div className="flex flex-col md:flex-row items-center justify-between gap-4 bg-blue-950/20 border border-blue-900/30 p-6 rounded-2xl">
              <div>
                <h3 className="text-xl font-semibold text-blue-400">Analisi Completata</h3>
                <p className="text-neutral-400 text-sm mt-1">
                  Controlla i nomi proposti qui sotto. Quando sei pronto, scarica lo script per rinominare i file.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-4 items-end sm:items-center">
                <div className="flex items-center gap-2 bg-neutral-900/80 border border-neutral-800 px-3 py-1.5 rounded-lg">
                  <span className="text-xs text-neutral-400 uppercase tracking-wider font-semibold">Filtro:</span>
                  <select 
                    value={filterType} 
                    onChange={(e) => setFilterType(e.target.value as any)}
                    className="bg-transparent text-white text-sm focus:outline-none cursor-pointer"
                  >
                    <option value="all">Tutti i file</option>
                    <option value="to_rename">Da rinominare</option>
                    <option value="correct">Già corretti</option>
                    <option value="problematic">Problematici</option>
                  </select>
                </div>
                {availableYears.length > 0 && (
                  <div className="flex items-center gap-2 bg-neutral-900/80 border border-neutral-800 px-3 py-1.5 rounded-lg">
                    <span className="text-xs text-neutral-400 uppercase tracking-wider font-semibold">Anno:</span>
                    <select 
                      value={selectedYear} 
                      onChange={(e) => setSelectedYear(e.target.value)}
                      className="bg-transparent text-white text-sm focus:outline-none cursor-pointer"
                    >
                      <option value="Tutti">Tutti</option>
                      {availableYears.map(y => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </div>
                )}
                <div className="flex gap-3">
                  <button
                    onClick={() => handleDownloadClick('windows')}
                    disabled={selectedCount === 0}
                    className="inline-flex items-center gap-2 bg-neutral-800 hover:bg-neutral-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Download className="w-4 h-4" /> Script Windows (.bat)
                  </button>
                  <button
                    onClick={() => handleDownloadClick('mac')}
                    disabled={selectedCount === 0}
                    className="inline-flex items-center gap-2 bg-neutral-800 hover:bg-neutral-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Download className="w-4 h-4" /> Script Mac/Linux (.sh)
                  </button>
                </div>
              </div>
            </div>

            {unmodifiedCount > 0 && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="bg-yellow-950/30 border border-yellow-900/50 text-yellow-400 p-5 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-4">
                  <AlertTriangle className="w-6 h-6 flex-shrink-0 mt-0.5" />
                  <div>
                    <h4 className="font-semibold text-lg">Attenzione: {unmodifiedCount} file non modificati</h4>
                    <p className="text-sm opacity-80 mt-1">
                      L'Intelligenza Artificiale non è riuscita a proporre un nome migliore per alcuni file, oppure il nome originale era già il migliore possibile ma non corrispondeva esattamente al formato standard. Questi file sono stati deselezionati per sicurezza e non verranno inclusi nello script.
                    </p>
                  </div>
                </div>
                <div className="flex gap-2 w-full sm:w-auto">
                  <button
                    onClick={() => setFilterType(filterType === 'problematic' ? 'all' : 'problematic')}
                    className="flex-1 sm:flex-none px-4 py-2 bg-yellow-900/30 hover:bg-yellow-900/50 border border-yellow-700/50 rounded-xl text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    {filterType === 'problematic' ? 'Mostra Tutti' : 'Vedi File'}
                  </button>
                  <button
                    onClick={reanalyzeProblematicFiles}
                    disabled={loading}
                    className="flex-1 sm:flex-none px-4 py-2 bg-yellow-600 hover:bg-yellow-500 text-yellow-950 rounded-xl text-sm font-bold transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    Rianalizza
                  </button>
                </div>
              </motion.div>
            )}

            {conflictCount > 0 && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="bg-red-950/30 border border-red-900/50 text-red-400 p-5 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-4">
                  <AlertCircle className="w-6 h-6 flex-shrink-0 mt-0.5" />
                  <div>
                    <h4 className="font-semibold text-lg">Pericolo Sovrascrittura: {conflictCount} conflitti rilevati</h4>
                    <p className="text-sm opacity-80 mt-1">
                      Il nome proposto per alcuni file è identico al nome originale di altri file già presenti nella cartella. Per prevenire la perdita di dati, questi file sono stati evidenziati in rosso e deselezionati.
                    </p>
                  </div>
                </div>
                <div className="flex gap-2 w-full sm:w-auto">
                  <button
                    onClick={() => setFilterType(filterType === 'problematic' ? 'all' : 'problematic')}
                    className="flex-1 sm:flex-none px-4 py-2 bg-red-900/30 hover:bg-red-900/50 border border-red-700/50 rounded-xl text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    {filterType === 'problematic' ? 'Mostra Tutti' : 'Vedi File'}
                  </button>
                  <button
                    onClick={reanalyzeProblematicFiles}
                    disabled={loading}
                    className="flex-1 sm:flex-none px-4 py-2 bg-red-600 hover:bg-red-500 text-red-950 rounded-xl text-sm font-bold transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    Rianalizza
                  </button>
                </div>
              </motion.div>
            )}

            <div className="flex flex-col md:flex-row gap-4 items-center justify-between bg-neutral-900/50 border border-neutral-800 p-4 rounded-2xl">
              <div className="relative w-full md:w-96">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-500" />
                <input
                  type="text"
                  placeholder="Cerca tra i file analizzati..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-neutral-950 border border-neutral-800 rounded-xl py-2 pl-10 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all"
                />
              </div>
              <div className="flex items-center gap-3 w-full md:w-auto">
                <button
                  onClick={toggleAllSelection}
                  className="flex-1 md:flex-none inline-flex items-center justify-center gap-2 bg-neutral-800 hover:bg-neutral-700 text-white px-4 py-2 rounded-xl text-sm font-medium transition-colors"
                >
                  {filteredFiles.every(f => f.selected || f.isAlreadyCorrect || f.originalName === f.proposedName || f.hasConflict) ? (
                    <><Square className="w-4 h-4" /> Deseleziona Tutti</>
                  ) : (
                    <><CheckSquare className="w-4 h-4" /> Seleziona Tutti</>
                  )}
                </button>
                <div className="text-xs text-neutral-500 font-medium px-2">
                  {filteredFiles.length} file mostrati
                </div>
              </div>
            </div>

            <div className="bg-neutral-900/50 border border-neutral-800 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-neutral-900 text-neutral-400 border-b border-neutral-800">
                    <tr>
                      <th className="p-4 w-12 text-center">✓</th>
                      <th className="p-4">Stato</th>
                      <th className="p-4">Nome Originale</th>
                      <th className="p-4">Nome Proposto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/50">
                    {filteredFiles.map((file, idx) => (
                      <tr 
                        key={idx} 
                        className={`transition-colors hover:bg-neutral-800/30 ${!file.selected && !file.isAlreadyCorrect && !file.hasConflict ? 'opacity-50' : ''} ${file.isAlreadyCorrect ? 'bg-green-950/5' : ''} ${file.hasConflict ? 'bg-red-950/20 border-l-4 border-l-red-500' : ''} ${(!file.isAlreadyCorrect && file.originalName === file.proposedName) ? 'bg-yellow-950/5' : ''}`}
                      >
                        <td className="p-4 text-center">
                          <input
                            type="checkbox"
                            checked={file.selected}
                            disabled={file.isAlreadyCorrect || file.originalName === file.proposedName || file.hasConflict}
                            onChange={() => toggleSelection(file.originalName)}
                            className="w-4 h-4 rounded border-neutral-700 bg-neutral-800 text-blue-500 focus:ring-blue-500 focus:ring-offset-neutral-900 disabled:opacity-30"
                          />
                        </td>
                        <td className="p-4">
                          {file.hasConflict ? (
                            <span className="inline-flex items-center gap-1.5 text-red-400 bg-red-400/10 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap">
                              <AlertCircle className="w-3.5 h-3.5" /> Conflitto
                            </span>
                          ) : file.isAlreadyCorrect ? (
                            <span className="inline-flex items-center gap-1.5 text-green-400 bg-green-400/10 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Già Corretto
                            </span>
                          ) : file.originalName === file.proposedName ? (
                            <span className="inline-flex items-center gap-1.5 text-yellow-400 bg-yellow-400/10 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap">
                              <AlertTriangle className="w-3.5 h-3.5" /> Nessuna Modifica
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-blue-400 bg-blue-400/10 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap">
                              <Sparkles className="w-3.5 h-3.5" /> Nuovo Nome
                            </span>
                          )}
                        </td>
                        <td className="p-4 text-neutral-400 font-mono text-xs break-all">
                          {file.originalName}
                        </td>
                        <td className={`p-4 font-medium break-all ${file.isAlreadyCorrect || file.originalName === file.proposedName ? 'text-neutral-500' : 'text-green-400'}`}>
                          {editingKey === file.originalName ? (
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 font-sans">
                              <input
                                type="text"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') saveInlineEdit(file.originalName);
                                  if (e.key === 'Escape') cancelInlineEdit();
                                }}
                                placeholder="Titolo del film"
                                className="flex-1 bg-neutral-950 border border-blue-500/60 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                                autoFocus
                              />
                              <input
                                type="text"
                                value={editYear}
                                onChange={(e) => setEditYear(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') saveInlineEdit(file.originalName);
                                  if (e.key === 'Escape') cancelInlineEdit();
                                }}
                                placeholder="Anno"
                                className="w-20 bg-neutral-950 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono focus:border-blue-500 focus:outline-none"
                              />
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => saveInlineEdit(file.originalName)}
                                  className="p-1.5 bg-green-600 hover:bg-green-500 text-white rounded-lg transition-colors"
                                  title="Conferma modifica"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelInlineEdit}
                                  className="p-1.5 bg-neutral-800 hover:bg-neutral-700 text-neutral-300 rounded-lg transition-colors"
                                  title="Annulla"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2">
                              <span>{file.proposedName}</span>
                              <div className="flex items-center gap-1 flex-shrink-0">
                                <button
                                  type="button"
                                  onClick={() => startInlineEdit(file)}
                                  className="p-1.5 hover:bg-neutral-800/80 rounded-md text-neutral-400 hover:text-blue-400 transition-colors"
                                  title="Modifica titolo o anno"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                {(file.originalTitle || file.director || (file.actors && file.actors.length > 0) || file.edition || file.year) && (
                                  <button
                                    type="button"
                                    onClick={() => toggleRowExpansion(file.originalName)}
                                    className="p-1.5 hover:bg-neutral-800/80 rounded-md text-neutral-400 hover:text-white transition-colors"
                                    title="Mostra/Nascondi dettagli"
                                  >
                                    {expandedRows[file.originalName] ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                          <AnimatePresence>
                            {expandedRows[file.originalName] && (
                              <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                className="overflow-hidden"
                              >
                                <div className="text-xs text-neutral-300 mt-3 p-3 bg-neutral-950/50 rounded-lg border border-neutral-800/50 space-y-1.5 font-sans">
                                  {file.year && <div><span className="font-semibold text-neutral-500 mr-1">Anno:</span> {file.year}</div>}
                                  {file.originalTitle && <div><span className="font-semibold text-neutral-500 mr-1">Titolo Originale:</span> {file.originalTitle}</div>}
                                  {file.director && <div><span className="font-semibold text-neutral-500 mr-1">Regia:</span> {file.director}</div>}
                                  {file.actors && file.actors.length > 0 && <div><span className="font-semibold text-neutral-500 mr-1">Cast:</span> {file.actors.join(', ')}</div>}
                                  {file.edition && <div><span className="font-semibold text-neutral-500 mr-1">Edizione:</span> {file.edition}</div>}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </motion.section>
        )}
        {/* Confirmation Dialog */}
        <AnimatePresence>
          {showConfirmDialog && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                onClick={cancelGenerateScript}
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 20 }}
                className="relative bg-neutral-900 border border-neutral-800 p-6 md:p-8 rounded-3xl max-w-md w-full shadow-2xl"
              >
                <h3 className="text-2xl font-bold text-white mb-2">Conferma Download</h3>
                <div className="text-neutral-400 mb-6 space-y-3">
                  <p>
                    Stai per scaricare uno script che rinominerà <strong className="text-white">{selectedCount}</strong> file video.
                  </p>
                  <div className="bg-blue-950/30 border border-blue-900/50 p-4 rounded-xl text-sm">
                    <strong className="text-blue-400 block mb-1">⚠️ Istruzione Importante:</strong>
                    Per funzionare correttamente su qualsiasi cartella o disco esterno, dovrai <strong>spostare il file scaricato all'interno della cartella che contiene i tuoi film</strong> prima di fare doppio clic per avviarlo.
                  </div>
                </div>
                <div className="flex justify-end gap-3">
                  <button
                    onClick={cancelGenerateScript}
                    className="px-5 py-2.5 rounded-xl font-medium text-neutral-300 hover:bg-neutral-800 transition-colors"
                  >
                    Annulla
                  </button>
                  <button
                    onClick={confirmGenerateScript}
                    className="px-5 py-2.5 rounded-xl font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors flex items-center gap-2"
                  >
                    <Download className="w-4 h-4" /> Scarica Script
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

      </div>
    </div>
  );
}
