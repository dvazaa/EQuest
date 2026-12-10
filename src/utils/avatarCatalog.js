/**
 * Katalog Avatar Karakter Bawaan EQuest (12 Pilihan Resmi).
 * Seluruh SVG ditulis statis secara internal sehingga bebas URL eksternal maupun unggahan pengguna.
 */

export const DEFAULT_AVATAR_ID = 'scholar_blue'

const LEGACY_AVATAR_MAP = {
  '👩‍🎓': 'explorer_mint',
  '🎓': 'scholar_blue',
  '🌐': 'astro_indigo',
  '👤': 'scholar_blue',
}

export const EQUEST_AVATARS = [
  {
    id: 'scholar_blue',
    name: 'Cendekia Biru',
    badge: 'Klasik EQuest',
    bgFrom: '#DBEAFE',
    bgTo: '#93C5FD',
    svg: `<defs><linearGradient id="av-g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#DBEAFE"/><stop offset="100%" stop-color="#60A5FA"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g1)"/>
      <circle cx="64" cy="18" r="9" fill="#FFFFFF" opacity="0.28"/>
      <path d="M16 80c2-15 11-23 24-23s22 8 24 23z" fill="#2D6BE4"/>
      <path d="M27 60c5 5 21 5 26 0l-4 10H31z" fill="#1D4ED8"/>
      <rect x="35" y="48" width="10" height="10" rx="4" fill="#F6C8AD"/>
      <circle cx="40" cy="39" r="16" fill="#FCE0CE"/>
      <circle cx="23.5" cy="40" r="3.4" fill="#F6C8AD"/>
      <circle cx="56.5" cy="40" r="3.4" fill="#F6C8AD"/>
      <path d="M24 35c1-11 9-16 16-16s15 5 16 16c-3-4-8-6-13-5-4 1-6 2-10 1-4-1-7 1-9 4z" fill="#1E293B"/>
      <ellipse cx="33.5" cy="40.5" rx="2.3" ry="2.7" fill="#0F172A"/>
      <ellipse cx="46.5" cy="40.5" rx="2.3" ry="2.7" fill="#0F172A"/>
      <circle cx="32.7" cy="39.5" r="0.85" fill="#FFFFFF"/>
      <circle cx="45.7" cy="39.5" r="0.85" fill="#FFFFFF"/>
      <ellipse cx="29.5" cy="44.2" rx="3" ry="1.6" fill="#F48FB1" opacity="0.55"/>
      <ellipse cx="50.5" cy="44.2" rx="3" ry="1.6" fill="#F48FB1" opacity="0.55"/>
      <path d="M36.5 46.5q3.5 3 7 0" fill="none" stroke="#B4535A" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M18 23l22-8 22 8-22 7z" fill="#0F2852"/>
      <path d="M27 26v6c0 3 6 5 13 5s13-2 13-5v-6l-13 4z" fill="#1E3A8A"/>
      <path d="M57 25v10" stroke="#FBBF24" stroke-width="2" stroke-linecap="round"/>
      <circle cx="57" cy="36.5" r="2.2" fill="#F59E0B"/>`,
  },
  {
    id: 'explorer_mint',
    name: 'Penjelajah Mint',
    badge: 'Eksplorasi',
    bgFrom: '#D1FAE5',
    bgTo: '#6EE7B7',
    svg: `<defs><linearGradient id="av-g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#D1FAE5"/><stop offset="100%" stop-color="#34D399"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g2)"/>
      <circle cx="18" cy="18" r="8" fill="#FFFFFF" opacity="0.32"/>
      <path d="M20 34c0-13 8-20 20-20s20 7 20 20v19c0 4-3 7-7 7H27c-4 0-7-3-7-7z" fill="#4A2C2A"/>
      <path d="M17 80c2-14 11-22 23-22s21 8 23 22z" fill="#059669"/>
      <path d="M32 58l8 8 8-8h-5v-3h-6v3z" fill="#ECFDF5"/>
      <rect x="35" y="48" width="10" height="10" rx="4" fill="#F6C8AD"/>
      <circle cx="40" cy="39" r="15.5" fill="#FFE3D3"/>
      <path d="M25 36c3-7 9-10 15-9 6 1 12 3 15 9-4-3-8-4-11-3-3 1-5 1-8 0-4-1-7 0-11 3z" fill="#5D3A36"/>
      <ellipse cx="33.5" cy="40.5" rx="2.3" ry="2.6" fill="#1F2937"/>
      <ellipse cx="46.5" cy="40.5" rx="2.3" ry="2.6" fill="#1F2937"/>
      <circle cx="32.8" cy="39.5" r="0.85" fill="#FFFFFF"/>
      <circle cx="45.8" cy="39.5" r="0.85" fill="#FFFFFF"/>
      <ellipse cx="29" cy="44" rx="2.9" ry="1.5" fill="#F472B6" opacity="0.5"/>
      <ellipse cx="51" cy="44" rx="2.9" ry="1.5" fill="#F472B6" opacity="0.5"/>
      <path d="M36.8 46.8q3.2 2.6 6.4 0" fill="none" stroke="#B4535A" stroke-width="1.8" stroke-linecap="round"/>
      <ellipse cx="42" cy="21" rx="16" ry="7.5" transform="rotate(-10 42 21)" fill="#10B981"/>
      <circle cx="43" cy="13.5" r="2.2" fill="#047857"/>
      <path d="M51 22l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.2-2.4 1.2.5-2.6-1.9-1.8 2.6-.4z" fill="#FDE047"/>`,
  },
  {
    id: 'astro_indigo',
    name: 'Astronot Galaksi',
    badge: 'Antariksa',
    bgFrom: '#E0E7FF',
    bgTo: '#818CF8',
    svg: `<defs><linearGradient id="av-g3" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#312E81"/><stop offset="100%" stop-color="#6366F1"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g3)"/>
      <circle cx="15" cy="17" r="1.5" fill="#FDE047"/>
      <circle cx="65" cy="20" r="1.8" fill="#FDE047"/>
      <circle cx="22" cy="60" r="1.2" fill="#C7D2FE"/>
      <path d="M16 80c2-15 11-23 24-23s22 8 24 23z" fill="#F8FAFC"/>
      <rect x="30" y="65" width="20" height="9" rx="3" fill="#4338CA"/>
      <circle cx="40" cy="69.5" r="2.2" fill="#38BDF8"/>
      <circle cx="40" cy="39" r="22" fill="#EEF2FF"/>
      <rect x="21" y="25" width="38" height="26" rx="13" fill="#1E1B4B"/>
      <path d="M25 32c3-4 8-5 15-5s12 1 15 5" fill="none" stroke="#818CF8" stroke-width="2" opacity="0.55" stroke-linecap="round"/>
      <circle cx="33.5" cy="38.5" r="2.7" fill="#38BDF8"/>
      <circle cx="46.5" cy="38.5" r="2.7" fill="#38BDF8"/>
      <circle cx="32.7" cy="37.6" r="0.9" fill="#FFFFFF"/>
      <circle cx="45.7" cy="37.6" r="0.9" fill="#FFFFFF"/>
      <path d="M36 44.5q4 2.5 8 0" fill="none" stroke="#93C5FD" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M38 14l2-5 2 5" fill="none" stroke="#A5B4FC" stroke-width="2" stroke-linecap="round"/>
      <circle cx="40" cy="9" r="2.5" fill="#FBBF24"/>`,
  },
  {
    id: 'cat_rose',
    name: 'Kucing Sakura',
    badge: 'Imut',
    bgFrom: '#FCE7F3',
    bgTo: '#F472B6',
    svg: `<defs><linearGradient id="av-g4" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FCE7F3"/><stop offset="100%" stop-color="#F472B6"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g4)"/>
      <path d="M21 31l3-15 11 9z" fill="#EC4899"/>
      <path d="M59 31l-3-15-11 9z" fill="#EC4899"/>
      <path d="M24 29l2-9 6 5z" fill="#FBCFE8"/>
      <path d="M56 29l-2-9-6 5z" fill="#FBCFE8"/>
      <path d="M16 80c2-15 11-23 24-23s22 8 24 23z" fill="#DB2777"/>
      <circle cx="40" cy="40" r="20" fill="#F472B6"/>
      <circle cx="40" cy="41" r="15" fill="#FFE6DD"/>
      <path d="M26 36c3-7 9-9 14-8 6 1 11 3 14 8-3-3-7-4-11-3-3 1-5 1-8 0-3-1-6 0-9 3z" fill="#6D4C41"/>
      <ellipse cx="33.8" cy="41.5" rx="2.3" ry="2.7" fill="#1F2937"/>
      <ellipse cx="46.2" cy="41.5" rx="2.3" ry="2.7" fill="#1F2937"/>
      <circle cx="33" cy="40.5" r="0.85" fill="#FFFFFF"/>
      <circle cx="45.4" cy="40.5" r="0.85" fill="#FFFFFF"/>
      <path d="M38.5 44.5l1.5 1.5 1.5-1.5" fill="#F43F5E"/>
      <path d="M36 47q2 2 4 0q2 2 4 0" fill="none" stroke="#BE185D" stroke-width="1.5" stroke-linecap="round"/>
      <ellipse cx="29" cy="45" rx="2.8" ry="1.4" fill="#FB7185" opacity="0.55"/>
      <ellipse cx="51" cy="45" rx="2.8" ry="1.4" fill="#FB7185" opacity="0.55"/>`,
  },
  {
    id: 'robo_cyan',
    name: 'E-Bot Pintar',
    badge: 'Teknologi',
    bgFrom: '#E0F2FE',
    bgTo: '#38BDF8',
    svg: `<defs><linearGradient id="av-g5" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#E0F2FE"/><stop offset="100%" stop-color="#0284C7"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g5)"/>
      <path d="M18 80c2-14 10-21 22-21s20 7 22 21z" fill="#E2E8F0"/>
      <circle cx="40" cy="68" r="4.5" fill="#0EA5E9"/>
      <line x1="40" y1="10" x2="40" y2="21" stroke="#0369A1" stroke-width="3" stroke-linecap="round"/>
      <circle cx="40" cy="9.5" r="3.8" fill="#38BDF8"/>
      <rect x="14" y="34" width="6" height="14" rx="3" fill="#0284C7"/>
      <rect x="60" y="34" width="6" height="14" rx="3" fill="#0284C7"/>
      <rect x="19" y="21" width="42" height="35" rx="13" fill="#F8FAFC" stroke="#0369A1" stroke-width="2"/>
      <rect x="24" y="28" width="32" height="19" rx="8" fill="#0F172A"/>
      <circle cx="33.5" cy="37.5" r="3.2" fill="#38BDF8"/>
      <circle cx="46.5" cy="37.5" r="3.2" fill="#38BDF8"/>
      <circle cx="32.5" cy="36.3" r="1.1" fill="#FFFFFF"/>
      <circle cx="45.5" cy="36.3" r="1.1" fill="#FFFFFF"/>
      <path d="M35 43.2q5 2.4 10 0" fill="none" stroke="#7DD3FC" stroke-width="1.8" stroke-linecap="round"/>`,
  },
  {
    id: 'wizard_purple',
    name: 'Penyihir Bintang',
    badge: 'Fantasi',
    bgFrom: '#EDE9FE',
    bgTo: '#A78BFA',
    svg: `<defs><linearGradient id="av-g6" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#EDE9FE"/><stop offset="100%" stop-color="#7C3AED"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g6)"/>
      <path d="M16 80c2-15 11-22 24-22s22 7 24 22z" fill="#5B21B6"/>
      <path d="M32 58l8 9 8-9z" fill="#DDD6FE"/>
      <rect x="35" y="48" width="10" height="10" rx="4" fill="#F6C8AD"/>
      <circle cx="40" cy="40" r="15.5" fill="#FCE0CE"/>
      <path d="M25 36c3-7 9-10 15-9 6 1 11 3 15 9-5-3-10-3-15-2-5 1-10 0-15 2z" fill="#312E81"/>
      <circle cx="33.2" cy="41" r="5" fill="#FFFFFF" fill-opacity="0.25" stroke="#4C1D95" stroke-width="1.6"/>
      <circle cx="46.8" cy="41" r="5" fill="#FFFFFF" fill-opacity="0.25" stroke="#4C1D95" stroke-width="1.6"/>
      <line x1="38.2" y1="41" x2="41.8" y2="41" stroke="#4C1D95" stroke-width="1.5"/>
      <circle cx="33.2" cy="41" r="2" fill="#1F2937"/>
      <circle cx="46.8" cy="41" r="2" fill="#1F2937"/>
      <circle cx="32.5" cy="40.2" r="0.7" fill="#FFFFFF"/>
      <circle cx="46.1" cy="40.2" r="0.7" fill="#FFFFFF"/>
      <path d="M36.5 48q3.5 2.4 7 0" fill="none" stroke="#B4535A" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M16 29h48c-4-4-11-5-24-5s-20 1-24 5z" fill="#4C1D95"/>
      <path d="M25 27L40 7l15 20z" fill="#6D28D9"/>
      <path d="M27 25h26" stroke="#FBBF24" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="40" cy="18" r="2.2" fill="#FDE047"/>`,
  },
  {
    id: 'sunny_amber',
    name: 'Pelukis Surya',
    badge: 'Kreatif',
    bgFrom: '#FEF3C7',
    bgTo: '#F59E0B',
    svg: `<defs><linearGradient id="av-g7" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FEF3C7"/><stop offset="100%" stop-color="#F59E0B"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g7)"/>
      <path d="M16 80c2-15 11-23 24-23s22 8 24 23z" fill="#D97706"/>
      <path d="M31 60c4 5 14 5 18 0" fill="none" stroke="#FEF3C7" stroke-width="2.5" stroke-linecap="round"/>
      <rect x="35" y="48" width="10" height="10" rx="4" fill="#F6C8AD"/>
      <circle cx="40" cy="40" r="15.5" fill="#FDE2CF"/>
      <circle cx="24" cy="36" r="5" fill="#C2410C"/>
      <circle cx="56" cy="36" r="5" fill="#C2410C"/>
      <path d="M25 32c2-11 9-17 15-17s13 6 15 17z" fill="#B45309"/>
      <rect x="23" y="27" width="34" height="6.5" rx="3.2" fill="#FDE047"/>
      <circle cx="40" cy="14" r="3" fill="#FDE047"/>
      <ellipse cx="33.5" cy="41" rx="2.3" ry="2.6" fill="#1F2937"/>
      <ellipse cx="46.5" cy="41" rx="2.3" ry="2.6" fill="#1F2937"/>
      <circle cx="32.7" cy="40" r="0.85" fill="#FFFFFF"/>
      <circle cx="45.7" cy="40" r="0.85" fill="#FFFFFF"/>
      <circle cx="28.5" cy="43.5" r="0.8" fill="#B45309" opacity="0.5"/>
      <circle cx="30.5" cy="45" r="0.8" fill="#B45309" opacity="0.5"/>
      <circle cx="51.5" cy="43.5" r="0.8" fill="#B45309" opacity="0.5"/>
      <circle cx="49.5" cy="45" r="0.8" fill="#B45309" opacity="0.5"/>
      <path d="M36.5 47.5q3.5 3 7 0" fill="none" stroke="#B4535A" stroke-width="1.8" stroke-linecap="round"/>`,
  },
  {
    id: 'panda_sage',
    name: 'Panda Bambu',
    badge: 'Tenang',
    bgFrom: '#DCFCE7',
    bgTo: '#4ADE80',
    svg: `<defs><linearGradient id="av-g8" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#DCFCE7"/><stop offset="100%" stop-color="#22C55E"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g8)"/>
      <circle cx="24" cy="21" r="7" fill="#1E293B"/>
      <circle cx="56" cy="21" r="7" fill="#1E293B"/>
      <path d="M16 80c2-15 11-23 24-23s22 8 24 23z" fill="#1E293B"/>
      <path d="M27 59c5 4 21 4 26 0l-4 10H31z" fill="#16A34A"/>
      <circle cx="40" cy="40" r="19" fill="#FFFFFF"/>
      <ellipse cx="32.5" cy="39" rx="5.2" ry="6.2" transform="rotate(-12 32.5 39)" fill="#1E293B"/>
      <ellipse cx="47.5" cy="39" rx="5.2" ry="6.2" transform="rotate(12 47.5 39)" fill="#1E293B"/>
      <circle cx="33" cy="38.5" r="2" fill="#FFFFFF"/>
      <circle cx="47" cy="38.5" r="2" fill="#FFFFFF"/>
      <circle cx="33.5" cy="38.5" r="1" fill="#0F172A"/>
      <circle cx="46.5" cy="38.5" r="1" fill="#0F172A"/>
      <ellipse cx="40" cy="44" rx="2.6" ry="1.8" fill="#1E293B"/>
      <path d="M36.5 47.5q1.8 2 3.5 0q1.8 2 3.5 0" fill="none" stroke="#1E293B" stroke-width="1.6" stroke-linecap="round"/>
      <ellipse cx="27.5" cy="44.5" rx="2.8" ry="1.5" fill="#FDA4AF" opacity="0.65"/>
      <ellipse cx="52.5" cy="44.5" rx="2.8" ry="1.5" fill="#FDA4AF" opacity="0.65"/>`,
  },
  {
    id: 'knight_crimson',
    name: 'Ksatria Juara',
    badge: 'Fokus',
    bgFrom: '#FEE2E2',
    bgTo: '#F87171',
    svg: `<defs><linearGradient id="av-g9" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FEE2E2"/><stop offset="100%" stop-color="#EF4444"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g9)"/>
      <path d="M16 80c2-15 11-23 24-23s22 8 24 23z" fill="#1E293B"/>
      <path d="M29 60h22l-4 11H33z" fill="#DC2626"/>
      <rect x="35" y="48" width="10" height="10" rx="4" fill="#F6C8AD"/>
      <path d="M21 36c0-11 8-19 19-19s19 8 19 19" fill="none" stroke="#991B1B" stroke-width="3.5" stroke-linecap="round"/>
      <circle cx="40" cy="40" r="15.5" fill="#FCE0CE"/>
      <path d="M24 35c2-10 9-15 16-15s14 5 16 15c-4-4-8-5-13-3-3 1-6 1-10-1-3-1-6 1-9 4z" fill="#0F172A"/>
      <rect x="24.5" y="26.5" width="31" height="5" rx="2.5" fill="#DC2626"/>
      <rect x="19" y="34" width="5.5" height="13" rx="2.7" fill="#DC2626"/>
      <rect x="55.5" y="34" width="5.5" height="13" rx="2.7" fill="#DC2626"/>
      <ellipse cx="33.5" cy="41" rx="2.3" ry="2.6" fill="#0F172A"/>
      <ellipse cx="46.5" cy="41" rx="2.3" ry="2.6" fill="#0F172A"/>
      <circle cx="32.8" cy="40" r="0.85" fill="#FFFFFF"/>
      <circle cx="45.8" cy="40" r="0.85" fill="#FFFFFF"/>
      <path d="M36 47.5q4 2.8 8 0" fill="none" stroke="#B4535A" stroke-width="1.8" stroke-linecap="round"/>`,
  },
  {
    id: 'fox_coral',
    name: 'Rubah Cerdik',
    badge: 'Strategis',
    bgFrom: '#FFEDD5',
    bgTo: '#FB923C',
    svg: `<defs><linearGradient id="av-g10" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFEDD5"/><stop offset="100%" stop-color="#F97316"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g10)"/>
      <path d="M21 31l4-16 11 9z" fill="#EA580C"/>
      <path d="M59 31l-4-16-11 9z" fill="#EA580C"/>
      <path d="M24 29l2-10 6 5z" fill="#FEF3C7"/>
      <path d="M56 29l-2-10-6 5z" fill="#FEF3C7"/>
      <path d="M16 80c2-15 11-23 24-23s22 8 24 23z" fill="#C2410C"/>
      <circle cx="40" cy="41" r="19" fill="#FB923C"/>
      <path d="M23 41c4-7 10-8 17-3 7-5 13-4 17 3 0 10-8 16-17 16S23 51 23 41z" fill="#FFF7ED"/>
      <ellipse cx="33" cy="41" rx="2.4" ry="2.7" fill="#1F2937"/>
      <ellipse cx="47" cy="41" rx="2.4" ry="2.7" fill="#1F2937"/>
      <circle cx="32.2" cy="40" r="0.85" fill="#FFFFFF"/>
      <circle cx="46.2" cy="40" r="0.85" fill="#FFFFFF"/>
      <circle cx="40" cy="45.5" r="2.2" fill="#1E293B"/>
      <path d="M36.8 49q3.2 2.4 6.4 0" fill="none" stroke="#9A3412" stroke-width="1.6" stroke-linecap="round"/>`,
  },
  {
    id: 'bunny_sky',
    name: 'Kelinci Awan',
    badge: 'Ramah',
    bgFrom: '#E0F2FE',
    bgTo: '#7DD3FC',
    svg: `<defs><linearGradient id="av-g11" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#E0F2FE"/><stop offset="100%" stop-color="#38BDF8"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g11)"/>
      <ellipse cx="29" cy="18" rx="5.5" ry="12" transform="rotate(-10 29 18)" fill="#FFFFFF"/>
      <ellipse cx="51" cy="18" rx="5.5" ry="12" transform="rotate(10 51 18)" fill="#FFFFFF"/>
      <ellipse cx="29" cy="19" rx="2.8" ry="8" transform="rotate(-10 29 19)" fill="#BAE6FD"/>
      <ellipse cx="51" cy="19" rx="2.8" ry="8" transform="rotate(10 51 19)" fill="#BAE6FD"/>
      <path d="M16 80c2-15 11-22 24-22s22 7 24 22z" fill="#0284C7"/>
      <circle cx="40" cy="41" r="19" fill="#FFFFFF"/>
      <circle cx="40" cy="42" r="14.5" fill="#FFE4D6"/>
      <path d="M27 36c4-6 9-8 13-7 5-1 9 1 13 7-4-2-9-2-13-1-4-1-9-1-13 1z" fill="#92400E"/>
      <ellipse cx="34" cy="42" rx="2.2" ry="2.6" fill="#1F2937"/>
      <ellipse cx="46" cy="42" rx="2.2" ry="2.6" fill="#1F2937"/>
      <circle cx="33.3" cy="41" r="0.8" fill="#FFFFFF"/>
      <circle cx="45.3" cy="41" r="0.8" fill="#FFFFFF"/>
      <ellipse cx="29.5" cy="45.5" rx="2.6" ry="1.4" fill="#FDA4AF" opacity="0.6"/>
      <ellipse cx="50.5" cy="45.5" rx="2.6" ry="1.4" fill="#FDA4AF" opacity="0.6"/>
      <path d="M37 47.5q3 2.3 6 0" fill="none" stroke="#BE123C" stroke-width="1.6" stroke-linecap="round"/>
      <circle cx="40" cy="24" r="2.2" fill="#F43F5E"/>`,
  },
  {
    id: 'owl_gold',
    name: 'Burung Hantu Bijak',
    badge: 'Mentor',
    bgFrom: '#FEF9C3',
    bgTo: '#EAB308',
    svg: `<defs><linearGradient id="av-g12" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FEF9C3"/><stop offset="100%" stop-color="#CA8A04"/></linearGradient></defs>
      <rect width="80" height="80" rx="20" fill="url(#av-g12)"/>
      <path d="M16 80c2-15 11-23 24-23s22 8 24 23z" fill="#78350F"/>
      <ellipse cx="40" cy="68" rx="11" ry="10" fill="#FEF3C7"/>
      <path d="M22 28l4-10 8 7z" fill="#92400E"/>
      <path d="M58 28l-4-10-8 7z" fill="#92400E"/>
      <circle cx="40" cy="39" r="19.5" fill="#B45309"/>
      <circle cx="32.5" cy="38.5" r="7.5" fill="#FEF3C7"/>
      <circle cx="47.5" cy="38.5" r="7.5" fill="#FEF3C7"/>
      <circle cx="32.5" cy="38.5" r="6" fill="none" stroke="#451A03" stroke-width="1.6"/>
      <circle cx="47.5" cy="38.5" r="6" fill="none" stroke="#451A03" stroke-width="1.6"/>
      <line x1="38.5" y1="38.5" x2="41.5" y2="38.5" stroke="#451A03" stroke-width="1.6"/>
      <circle cx="32.5" cy="38.5" r="2.8" fill="#0F172A"/>
      <circle cx="47.5" cy="38.5" r="2.8" fill="#0F172A"/>
      <circle cx="31.7" cy="37.6" r="1" fill="#FFFFFF"/>
      <circle cx="46.7" cy="37.6" r="1" fill="#FFFFFF"/>
      <path d="M37.5 44h5l-2.5 4z" fill="#F59E0B"/>`,
  },
]

export const ALLOWED_AVATAR_IDS = EQUEST_AVATARS.map((item) => item.id)

export function isValidAvatarId(avatarId) {
  return typeof avatarId === 'string' && ALLOWED_AVATAR_IDS.includes(avatarId)
}

export function resolveAvatarId(raw) {
  if (isValidAvatarId(raw)) return raw
  if (typeof raw === 'string' && LEGACY_AVATAR_MAP[raw]) {
    return LEGACY_AVATAR_MAP[raw]
  }
  return DEFAULT_AVATAR_ID
}

export function resolveAvatar(raw) {
  const id = resolveAvatarId(raw)
  return EQUEST_AVATARS.find((item) => item.id === id) || EQUEST_AVATARS[0]
}
