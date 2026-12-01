import type { FileRecord, FolderRecord, ToastMessage } from '../types/storage';
import {
  DeleteConfirmModal,
  FileInfoModal,
  FolderPickerModal,
  NewFolderModal,
  RenameModal,
} from './ActionModals';

export type ModalState =
  | { type: 'none' }
  | { type: 'newFolder'; parentId: string }
  | { type: 'renameFile'; file: FileRecord }
  | { type: 'renameFolder'; folder: FolderRecord }
  | { type: 'moveFiles'; files: FileRecord[] }
  | { type: 'copyFiles'; files: FileRecord[] }
  | { type: 'moveFolder'; folder: FolderRecord }
  | { type: 'copyFolder'; folder: FolderRecord }
  | { type: 'fileInfo'; file: FileRecord }
  | { type: 'deleteFiles'; files: FileRecord[] }
  | { type: 'deleteFolder'; folder: FolderRecord };

interface ActionModalsWrapperProps {
  modalState: ModalState;
  folders: FolderRecord[];
  allFiles: FileRecord[];
  ownerId: string;
  onClose: () => void;
  onClearSelection: () => void;
  onToast: (type: ToastMessage['type'], title: string, description?: string) => void;
  actions: {
    createFolderRecord: (ownerId: string, name: string, parentId?: string, color?: string) => Promise<FolderRecord>;
    renameFileRecord: (file: FileRecord, newName: string) => Promise<void>;
    renameFolderRecord: (folderId: string, name: string, color?: string, existingColor?: string) => Promise<void>;
    moveFilesBatch: (fileIds: string[], targetFolderId: string) => Promise<void>;
    copyFilesBatch: (ownerId: string, files: FileRecord[], targetFolderId: string) => Promise<void>;
    moveFolderRecord: (folderId: string, targetParentId: string) => Promise<void>;
    copyFolderCascade: (
      ownerId: string,
      sourceFolder: FolderRecord,
      targetParentId: string,
      allFolders: FolderRecord[],
      allFiles: FileRecord[]
    ) => Promise<void>;
    deleteFilesBatch: (files: FileRecord[]) => Promise<void>;
    deleteFolderCascade: (
      folder: FolderRecord,
      allFolders: FolderRecord[],
      allFiles: FileRecord[]
    ) => Promise<void>;
  };
}

function getDescendantFolderIds(rootFolderId: string, allFolders: FolderRecord[]): Set<string> {
  const excluded = new Set<string>([rootFolderId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const f of allFolders) {
      if (excluded.has(f.parentId) && !excluded.has(f.id)) {
        excluded.add(f.id);
        expanded = true;
      }
    }
  }
  return excluded;
}

export function ActionModalsWrapper({
  modalState,
  folders,
  allFiles,
  ownerId,
  onClose,
  onClearSelection,
  onToast,
  actions,
}: ActionModalsWrapperProps) {
  if (modalState.type === 'none') return null;

  if (modalState.type === 'newFolder') {
    return (
      <NewFolderModal
        onClose={onClose}
        onConfirm={async (name, color) => {
          await actions.createFolderRecord(ownerId, name, modalState.parentId, color);
          onToast('success', 'Folder created', name);
        }}
      />
    );
  }

  if (modalState.type === 'renameFile') {
    return (
      <RenameModal
        initialName={modalState.file.name}
        kind="file"
        onClose={onClose}
        onConfirm={async (newName) => {
          await actions.renameFileRecord(modalState.file, newName);
          onToast('success', 'File renamed', newName);
        }}
      />
    );
  }

  if (modalState.type === 'renameFolder') {
    return (
      <RenameModal
        initialName={modalState.folder.name}
        kind="folder"
        onClose={onClose}
        onConfirm={async (newName) => {
          await actions.renameFolderRecord(modalState.folder.id, newName, modalState.folder.color);
          onToast('success', 'Folder renamed', newName);
        }}
      />
    );
  }

  if (modalState.type === 'moveFiles') {
    const count = modalState.files.length;
    return (
      <FolderPickerModal
        mode="move"
        itemLabel={count === 1 ? modalState.files[0].name : `${count} files`}
        folders={folders}
        initialFolderId={modalState.files[0]?.folderId || 'root'}
        onClose={onClose}
        onConfirm={async (targetFolderId) => {
          await actions.moveFilesBatch(
            modalState.files.map((f) => f.id),
            targetFolderId
          );
          onClearSelection();
          onToast('success', `Moved ${count} file${count === 1 ? '' : 's'}`);
        }}
      />
    );
  }

  if (modalState.type === 'copyFiles') {
    const count = modalState.files.length;
    return (
      <FolderPickerModal
        mode="copy"
        itemLabel={count === 1 ? modalState.files[0].name : `${count} files`}
        folders={folders}
        initialFolderId={modalState.files[0]?.folderId || 'root'}
        onClose={onClose}
        onConfirm={async (targetFolderId) => {
          await actions.copyFilesBatch(ownerId, modalState.files, targetFolderId);
          onClearSelection();
          onToast('success', `Copied ${count} file${count === 1 ? '' : 's'}`);
        }}
      />
    );
  }

  if (modalState.type === 'moveFolder') {
    return (
      <FolderPickerModal
        mode="move"
        itemLabel={modalState.folder.name}
        folders={folders}
        excludedFolderIds={getDescendantFolderIds(modalState.folder.id, folders)}
        initialFolderId={modalState.folder.parentId}
        onClose={onClose}
        onConfirm={async (targetFolderId) => {
          await actions.moveFolderRecord(modalState.folder.id, targetFolderId);
          onToast('success', 'Folder moved', modalState.folder.name);
        }}
      />
    );
  }

  if (modalState.type === 'copyFolder') {
    return (
      <FolderPickerModal
        mode="copy"
        itemLabel={modalState.folder.name}
        folders={folders}
        excludedFolderIds={getDescendantFolderIds(modalState.folder.id, folders)}
        initialFolderId={modalState.folder.parentId}
        onClose={onClose}
        onConfirm={async (targetFolderId) => {
          await actions.copyFolderCascade(
            ownerId,
            modalState.folder,
            targetFolderId,
            folders,
            allFiles
          );
          onToast('success', 'Folder copied', modalState.folder.name);
        }}
      />
    );
  }

  if (modalState.type === 'fileInfo') {
    const folderName =
      modalState.file.folderId === 'root'
        ? 'My Vault (Root)'
        : folders.find((f) => f.id === modalState.file.folderId)?.name || 'Unknown folder';
    return <FileInfoModal file={modalState.file} folderName={folderName} onClose={onClose} />;
  }

  if (modalState.type === 'deleteFiles') {
    const count = modalState.files.length;
    return (
      <DeleteConfirmModal
        title={`Delete ${count === 1 ? 'File' : `${count} Files`}`}
        description={
          count === 1
            ? `Are you sure you want to permanently delete "${modalState.files[0].name}"? This removes the file from cloud storage and revokes any active share link.`
            : `Are you sure you want to permanently delete ${count} selected files? This removes all selected objects from cloud storage and cannot be undone.`
        }
        confirmLabel={`Delete ${count === 1 ? 'File' : `${count} Files`}`}
        onClose={onClose}
        onConfirm={async () => {
          await actions.deleteFilesBatch(modalState.files);
          onClearSelection();
          onToast('success', `Deleted ${count} file${count === 1 ? '' : 's'}`);
        }}
      />
    );
  }

  if (modalState.type === 'deleteFolder') {
    return (
      <DeleteConfirmModal
        title="Delete Folder"
        description={`Are you sure you want to permanently delete "${modalState.folder.name}" and all nested folders and files inside it? This cannot be undone.`}
        confirmLabel="Delete Folder"
        onClose={onClose}
        onConfirm={async () => {
          await actions.deleteFolderCascade(modalState.folder, folders, allFiles);
          onToast('success', 'Folder deleted', modalState.folder.name);
        }}
      />
    );
  }

  return null;
}
