export type Option = { letter: string; text: string };

export type Correction = {
  correct: string[];
  answer_text: string | null;
  trap: string | null;
  source: string | null;
};

export type PublicQuestion = {
  id: string;
  kind: 'annale' | 'entrainement';
  format: 'qcm' | 'qroc';
  theme: string | null;
  stem: string;
  options: Option[];
  source: string | null;
  course_id: string | null;
  position?: number;
  answer?: { selected: string[]; errors: number | null; points: number };
  correction?: Correction;
};

export type Challenge = {
  day: string;
  closes_at: string;
  closed: boolean;
  questions: PublicQuestion[];
};

export type LeaderRow = {
  rank: number;
  pseudo: string;
  points: number;
  answered: number;
  perfect: number;
  is_me: boolean;
};

export type AnswerResult = Correction & { errors: number | null; points: number };
