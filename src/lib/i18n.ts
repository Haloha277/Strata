import type { LanguageCode } from '../types/storage';

type Dictionary = {
  nav: {
    home: string;
    files: string;
    global: string;
    shared: string;
    recent: string;
    profile: string;
  };
  actions: {
    upload: string;
    uploadFiles: string;
    uploadFolder: string;
    newFolder: string;
    searchPlaceholder: string;
    selectAll: string;
    deselectAll: string;
    signOut: string;
  };
  home: {
    greetingMorning: string;
    greetingAfternoon: string;
    greetingEvening: string;
    storageTitle: string;
    usedOf: string;
    available: string;
    quickActions: string;
    recentUploads: string;
    recentlyAccessed: string;
    viewAllFiles: string;
  };
  categories: {
    all: string;
    images: string;
    videos: string;
    documents: string;
    audio: string;
    archives: string;
    software: string;
    code: string;
    other: string;
    shared: string;
    favorites: string;
  };
  profile: {
    title: string;
    subtitle: string;
    appearance: string;
    language: string;
    security: string;
    dangerZone: string;
    deleteAccount: string;
  };
};

const translations: Record<LanguageCode, Dictionary> = {
  en: {
    nav: { home: 'Home', files: 'Files', global: 'Global', shared: 'Shared', recent: 'Recent', profile: 'Profile' },
    actions: {
      upload: 'Upload',
      uploadFiles: 'Upload Files',
      uploadFolder: 'Upload Folder',
      newFolder: 'New Folder',
      searchPlaceholder: 'Search files, extensions, folders, or sizes...',
      selectAll: 'Select All',
      deselectAll: 'Deselect All',
      signOut: 'Sign Out',
    },
    home: {
      greetingMorning: 'Good morning',
      greetingAfternoon: 'Good afternoon',
      greetingEvening: 'Good evening',
      storageTitle: 'Cloud Vault Capacity',
      usedOf: 'used of',
      available: 'available',
      quickActions: 'Quick Actions',
      recentUploads: 'Recent Uploads',
      recentlyAccessed: 'Recently Accessed',
      viewAllFiles: 'Open File Manager',
    },
    categories: {
      all: 'All Files',
      images: 'Images',
      videos: 'Videos',
      documents: 'Documents',
      audio: 'Audio',
      archives: 'Archives',
      software: 'Software',
      code: 'Code',
      other: 'Other',
      shared: 'Shared',
      favorites: 'Favorites',
    },
    profile: {
      title: 'Profile & Settings',
      subtitle: 'Manage your persistent account, storage quota, theme, and security preferences.',
      appearance: 'Appearance',
      language: 'Language',
      security: 'Security & Isolation',
      dangerZone: 'Account Removal',
      deleteAccount: 'Delete Account',
    },
  },
  es: {
    nav: { home: 'Inicio', files: 'Archivos', global: 'Global', shared: 'Compartido', recent: 'Reciente', profile: 'Perfil' },
    actions: {
      upload: 'Subir',
      uploadFiles: 'Subir archivos',
      uploadFolder: 'Subir carpeta',
      newFolder: 'Nueva carpeta',
      searchPlaceholder: 'Buscar archivos, extensiones o carpetas...',
      selectAll: 'Seleccionar todo',
      deselectAll: 'Deseleccionar',
      signOut: 'Cerrar sesión',
    },
    home: {
      greetingMorning: 'Buenos días',
      greetingAfternoon: 'Buenas tardes',
      greetingEvening: 'Buenas noches',
      storageTitle: 'Capacidad de Bóveda',
      usedOf: 'usados de',
      available: 'disponible',
      quickActions: 'Acciones rápidas',
      recentUploads: 'Subidas recientes',
      recentlyAccessed: 'Vistos recientemente',
      viewAllFiles: 'Abrir gestor de archivos',
    },
    categories: {
      all: 'Todos',
      images: 'Imágenes',
      videos: 'Videos',
      documents: 'Documentos',
      audio: 'Audio',
      archives: 'Archivos ZIP',
      software: 'Software',
      code: 'Código',
      other: 'Otros',
      shared: 'Compartidos',
      favorites: 'Favoritos',
    },
    profile: {
      title: 'Perfil y Ajustes',
      subtitle: 'Administra tu cuenta persistente, almacenamiento, tema y seguridad.',
      appearance: 'Apariencia',
      language: 'Idioma',
      security: 'Seguridad y Aislamiento',
      dangerZone: 'Eliminación de Cuenta',
      deleteAccount: 'Eliminar cuenta',
    },
  },
  fr: {
    nav: { home: 'Accueil', files: 'Fichiers', global: 'Global', shared: 'Partagés', recent: 'Récents', profile: 'Profil' },
    actions: {
      upload: 'Importer',
      uploadFiles: 'Importer des fichiers',
      uploadFolder: 'Importer un dossier',
      newFolder: 'Nouveau dossier',
      searchPlaceholder: 'Rechercher fichiers, extensions ou dossiers...',
      selectAll: 'Tout sélectionner',
      deselectAll: 'Tout désélectionner',
      signOut: 'Se déconnecter',
    },
    home: {
      greetingMorning: 'Bonjour',
      greetingAfternoon: 'Bon après-midi',
      greetingEvening: 'Bonsoir',
      storageTitle: 'Capacité du Coffre',
      usedOf: 'utilisés sur',
      available: 'disponible',
      quickActions: 'Actions rapides',
      recentUploads: 'Imports récents',
      recentlyAccessed: 'Consultés récemment',
      viewAllFiles: 'Ouvrir les fichiers',
    },
    categories: {
      all: 'Tous',
      images: 'Images',
      videos: 'Vidéos',
      documents: 'Documents',
      audio: 'Audio',
      archives: 'Archives',
      software: 'Logiciels',
      code: 'Code',
      other: 'Autres',
      shared: 'Partagés',
      favorites: 'Favoris',
    },
    profile: {
      title: 'Profil et Paramètres',
      subtitle: 'Gérez votre compte, votre espace de stockage, votre thème et votre sécurité.',
      appearance: 'Apparence',
      language: 'Langue',
      security: 'Sécurité',
      dangerZone: 'Suppression du compte',
      deleteAccount: 'Supprimer le compte',
    },
  },
  de: {
    nav: { home: 'Start', files: 'Dateien', global: 'Global', shared: 'Geteilt', recent: 'Verlauf', profile: 'Profil' },
    actions: {
      upload: 'Hochladen',
      uploadFiles: 'Dateien hochladen',
      uploadFolder: 'Ordner hochladen',
      newFolder: 'Neuer Ordner',
      searchPlaceholder: 'Dateien, Endungen oder Ordner suchen...',
      selectAll: 'Alle auswählen',
      deselectAll: 'Auswahl aufheben',
      signOut: 'Abmelden',
    },
    home: {
      greetingMorning: 'Guten Morgen',
      greetingAfternoon: 'Guten Tag',
      greetingEvening: 'Guten Abend',
      storageTitle: 'Cloud-Speicher',
      usedOf: 'belegt von',
      available: 'verfügbar',
      quickActions: 'Schnellaktionen',
      recentUploads: 'Neueste Uploads',
      recentlyAccessed: 'Zuletzt geöffnet',
      viewAllFiles: 'Dateimanager öffnen',
    },
    categories: {
      all: 'Alle',
      images: 'Bilder',
      videos: 'Videos',
      documents: 'Dokumente',
      audio: 'Audio',
      archives: 'Archive',
      software: 'Software',
      code: 'Code',
      other: 'Sonstige',
      shared: 'Geteilt',
      favorites: 'Favoriten',
    },
    profile: {
      title: 'Profil & Einstellungen',
      subtitle: 'Verwalten Sie Ihr Konto, Speicherplatz, Design und Sicherheit.',
      appearance: 'Erscheinungsbild',
      language: 'Sprache',
      security: 'Sicherheit',
      dangerZone: 'Kontolöschung',
      deleteAccount: 'Konto löschen',
    },
  },
  ja: {
    nav: { home: 'ホーム', files: 'ファイル', global: 'グローバル', shared: '共有', recent: '履歴', profile: 'プロフィール' },
    actions: {
      upload: 'アップロード',
      uploadFiles: 'ファイルをアップロード',
      uploadFolder: 'フォルダをアップロード',
      newFolder: '新規フォルダ',
      searchPlaceholder: 'ファイル名、拡張子、フォルダを検索...',
      selectAll: 'すべて選択',
      deselectAll: '選択解除',
      signOut: 'サインアウト',
    },
    home: {
      greetingMorning: 'おはようございます',
      greetingAfternoon: 'こんにちは',
      greetingEvening: 'こんばんは',
      storageTitle: 'クラウド容量',
      usedOf: '使用中 /',
      available: '空き容量',
      quickActions: 'クイック操作',
      recentUploads: '最近のアップロード',
      recentlyAccessed: '最近開いたファイル',
      viewAllFiles: 'ファイル管理を開く',
    },
    categories: {
      all: 'すべて',
      images: '画像',
      videos: '動画',
      documents: 'ドキュメント',
      audio: '音声',
      archives: 'アーカイブ',
      software: 'ソフトウェア',
      code: 'コード',
      other: 'その他',
      shared: '共有中',
      favorites: 'お気に入り',
    },
    profile: {
      title: 'プロフィールと設定',
      subtitle: 'アカウント情報、ストレージ容量、テーマ、セキュリティ設定を管理します。',
      appearance: '外観テーマ',
      language: '言語',
      security: 'セキュリティ',
      dangerZone: 'アカウント削除',
      deleteAccount: 'アカウントを削除',
    },
  },
};

export function getDictionary(lang: LanguageCode | undefined): Dictionary {
  return translations[lang || 'en'] || translations.en;
}
