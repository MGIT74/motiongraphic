export type ComponentKey =
  | "kinetic-type-01"
  | "text-reveal-01"
  | "notification-stack-premium-02"
  | "elastic-text-01"
  | "shape-morph-01"
  | "staggered-cards-01"
  | "logo-reveal-01"
  | "minimal-saas-ui-01";

export type EntranceDirection = "top" | "bottom" | "left" | "right";

export interface AnimationConfig {
  /** Direction d’entrée des éléments UI Motion. */
  entranceDirection?: EntranceDirection;
  /** Texte principal affiché par l'animation */
  text: string;
  /** Couleur principale de l'animation (format CSS) */
  primaryColor: string;
  /** Couleur d'accent secondaire (format CSS) */
  accentColor: string;
  /** Couleur de fond du cadre d'animation (format CSS) */
  backgroundColor: string;
  /** Durée d'un cycle en secondes (utilisée comme base de timing) */
  duration: number;
  /** Multiplicateur de vitesse (0.25 - 3) */
  speed: number;
  /** Police (identifiant de la liste blanche BRAND_FONTS) — optionnel. */
  fontFamily?: string;
  /** Logo importé (data URL image, ≤ 400 Ko) — utilisé par Logo Reveal. */
  logoUrl?: string;
  /** Alignement du texte : gauche, centre, droite ou justifié (défaut : centre). */
  align?: "left" | "center" | "right" | "justify";
  /** Taille du texte (multiplicateur, 0.3–3, défaut 1). */
  fontSize?: number;
  /** Interligne vertical (multiplicateur, 0.6–2.5, défaut 1). */
  lineHeight?: number;
  /** Espacement des lettres (em ajoutés, −0.1 à 0.6, défaut 0). */
  letterSpacing?: number;
  /** Espacement des mots (em ajoutés, −0.2 à 1.5, défaut 0). */
  wordSpacing?: number;
  /**
   * Couleur lettre par lettre : position dans `text` → couleur. Présent (même vide) :
   * les lettres non listées prennent `primaryColor` et les accents automatiques sont coupés.
   */
  charColors?: Record<string, string>;
  /** Animation sur mesure : valeurs de ses réglages déclarés (clé → texte, couleur ou nombre). */
  fields?: Record<string, string | number | Array<Record<string, string | number>>>;
  /** Animation sur mesure : placement de chaque partie (déplacement, taille, rotation, masquage). */
  parts?: Record<string, { dx?: number; dy?: number; s?: number; r?: number; hidden?: boolean }>;
}

export interface AnimationComponentProps {
  config: AnimationConfig;
}