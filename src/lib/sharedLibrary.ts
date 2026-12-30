export interface SharedLibrary {
  folderName: string;
  dirHandle: any | null;
  fileList: File[] | null;
}

export interface PendingEditTarget {
  path: string;
  name: string;
}
