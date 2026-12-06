/** Fonctionnalités de l'intra que le bocal peut couper (une par carte de l'accueil). */
export const FEATURES = [
  { key: 'activite', label: 'Activité de la promo', desc: 'Fil en direct : qui se met au travail, caps d’heures, séries de jours, nouveaux inscrits.', off: "Arrête l'enregistrement des activités et retire le fil de l'accueil." },
  { key: 'agenda', label: 'Agenda', desc: "Cours, TP et échéances importés de Moodle.", off: "La carte disparaît de l'accueil." },
  { key: 'corrections', label: 'Corrections', desc: 'Carte « Corrections » : corrections prévues comme corrigé et comme correcteur, correcteurs à évaluer, camarades qui attendent, bouton pour poser ses disponibilités.', off: "La carte disparaît de l'accueil ; les corrections restent possibles depuis les pages projet." },
  { key: 'creneaux', label: 'Créneaux de correction', desc: 'Planning des disponibilités des correcteurs et réservation d’un créneau à l’aveugle, correcteur révélé 15 min avant l’oral.', off: 'Plus de planning ni de réservation sur créneau : les corrections se demandent « dès que possible ».' },
  { key: 'logtime', label: 'Logtime', desc: "Temps passé sur l'intra, semaine par semaine.", off: "Le temps passé n'est plus affiché." },
  { key: 'projets', label: 'Mes projets', desc: 'Carte « Mes projets » : tous les projets du holy graph auxquels l’étudiant est inscrit, les plus urgents en premier.', off: "La carte disparaît de l'accueil ; les inscriptions restent possibles depuis le holy graph." },
  { key: 'defi', label: 'Défi du jour', desc: '20 questions communes chaque jour, classement en direct.', off: 'Arrête aussi le tirage automatique du défi chaque nuit.' },
  { key: 'expertises', label: 'Expertises', desc: 'QCM validés, points forts et points faibles.', off: 'La toile des points forts disparaît.' },
] as const;

export type FeatureKey = (typeof FEATURES)[number]['key'];

