/** Astres d'un cours : éteint, apprenant, brillant, maîtrisé (et pâli quand on ne le révise plus). */
export const STAR_CSS = `
.star{display:inline-block;border-radius:50%;flex:none;position:relative;transition:box-shadow .6s,filter .6s,background .6s}
.star.s-none{background:radial-gradient(circle at 35% 30%,#2A4D74,#10304F 75%);box-shadow:inset 0 0 0 1px #24486E}
.star.s-app{background:radial-gradient(circle at 35% 30%,#85B7EB,#378ADD 50%,#0C447C);box-shadow:0 0 18px rgba(55,138,221,.6)}
.star.s-bri{background:radial-gradient(circle at 35% 30%,#FFFFFF,#85B7EB 55%,#378ADD);box-shadow:0 0 26px rgba(133,183,235,.85)}
.star.s-gold{background:radial-gradient(circle at 35% 30%,#FFF3C4,#EF9F27 55%,#8A5A0B);box-shadow:0 0 28px rgba(239,159,39,.85)}
.star.pale{filter:saturate(.45) brightness(.7)}
.star.pulse{animation:starpulse 3.2s ease-in-out infinite}
.star.s-gold.pulse{animation-name:starpulseg}
@keyframes starpulse{50%{box-shadow:0 0 38px rgba(55,138,221,.9),0 0 80px rgba(55,138,221,.35)}}
@keyframes starpulseg{50%{box-shadow:0 0 40px rgba(239,159,39,1),0 0 90px rgba(239,159,39,.35)}}
@media (prefers-reduced-motion:reduce){.star.pulse{animation:none}}
`;
