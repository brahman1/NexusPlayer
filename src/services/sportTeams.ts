/**
 * Football clubs and national teams as channels of several languages write them: Latin names, short
 * forms and Arabic names. Two event names, or an event and a guide title, name the same match when both
 * sides lead to the same teams. A local list, versioned with the code: no outside service is asked.
 * A side not in the list keeps its own written form as its key: the match stays, grouped less well.
 *
 * One line per team, its names separated by `|`; the first name is the team's key.
 */
const TEAMS = [
  // National teams
  'France|Les Bleus|فرنسا', 'Germany|Allemagne|Deutschland|Alemania|Germania|ألمانيا', 'Spain|Espagne|España|Spagna|Espanha|إسبانيا|اسبانيا',
  'Italy|Italie|Italia|إيطاليا|ايطاليا', 'England|Angleterre|Inglaterra|Inghilterra|إنجلترا|انجلترا', 'Portugal|البرتغال',
  'Netherlands|Pays-Bas|Pays Bas|Holland|Hollande|Nederland|Países Bajos|Paesi Bassi|هولندا', 'Belgium|Belgique|België|Bélgica|Belgio|بلجيكا',
  'Croatia|Croatie|Hrvatska|Croacia|كرواتيا', 'Switzerland|Suisse|Schweiz|Suiza|Svizzera|سويسرا', 'Austria|Autriche|Österreich|النمسا',
  'Denmark|Danemark|Danmark|Dinamarca|الدنمارك', 'Sweden|Suède|Sverige|Suecia|السويد', 'Norway|Norvège|Norge|Noruega|النرويج',
  'Poland|Pologne|Polska|Polonia|بولندا', 'Czech Republic|Czechia|République tchèque|Tchéquie|Česko|التشيك', 'Scotland|Écosse|Ecosse|Escocia|اسكتلندا',
  'Wales|Pays de Galles|Gales|ويلز', 'Ireland|Irlande|Irlanda|أيرلندا', 'Serbia|Serbie|Srbija|صربيا', 'Ukraine|Ucrania|أوكرانيا',
  'Turkey|Türkiye|Turquie|Turquía|Turchia|تركيا', 'Greece|Grèce|Grecia|اليونان', 'Hungary|Hongrie|Magyarország|Hungría|المجر', 'Romania|Roumanie|Rumania|رومانيا',
  'Albania|Albanie|Shqipëria|ألبانيا', 'Slovakia|Slovaquie|سلوفاكيا', 'Slovenia|Slovénie|سلوفينيا', 'Georgia|Géorgie|جورجيا', 'Bosnia and Herzegovina|Bosnie|Bosnia|البوسنة',
  'Morocco|Maroc|Marruecos|Marocco|المغرب', 'Algeria|Algérie|Argelia|الجزائر', 'Tunisia|Tunisie|Túnez|تونس', 'Egypt|Égypte|Egypte|Egipto|مصر',
  'Libya|Libye|ليبيا', 'Senegal|Sénégal|السنغال', 'Ivory Coast|Côte d’Ivoire|Cote d Ivoire|Costa de Marfil|ساحل العاج|كوت ديفوار', 'Cameroon|Cameroun|الكاميرون',
  'Nigeria|نيجيريا', 'Ghana|غانا', 'Mali|مالي', 'South Africa|Afrique du Sud|جنوب أفريقيا', 'DR Congo|RD Congo|Congo RD|الكونغو الديمقراطية',
  'Burkina Faso|بوركينا فاسو', 'Guinea|Guinée|غينيا', 'Mauritania|Mauritanie|موريتانيا', 'Cape Verde|Cap-Vert|Cap Vert|الرأس الأخضر', 'Gabon|الغابون',
  'Saudi Arabia|Arabie saoudite|Arabia Saudita|السعودية', 'Qatar|قطر', 'United Arab Emirates|UAE|Émirats arabes unis|Emirats|الإمارات', 'Iraq|Irak|العراق',
  'Jordan|Jordanie|الأردن', 'Syria|Syrie|سوريا', 'Lebanon|Liban|لبنان', 'Palestine|فلسطين', 'Oman|عمان', 'Kuwait|Koweït|الكويت', 'Bahrain|Bahreïn|البحرين',
  'Iran|إيران', 'Japan|Japon|Japón|Giappone|اليابان', 'South Korea|Korea Republic|Corée du Sud|Corea del Sur|كوريا الجنوبية', 'Australia|Australie|أستراليا', 'China|Chine|الصين',
  'Brazil|Brésil|Brasil|Brasile|البرازيل', 'Argentina|Argentine|الأرجنتين', 'Uruguay|الأوروغواي', 'Colombia|Colombie|كولومبيا', 'Chile|Chili|تشيلي',
  'Mexico|Mexique|México|Messico|المكسيك', 'United States|USA|USMNT|États-Unis|Etats-Unis|Estados Unidos|الولايات المتحدة', 'Canada|كندا', 'Peru|Pérou|Perú|بيرو', 'Ecuador|Équateur|الإكوادور',
  // France
  'Paris Saint-Germain|PSG|Paris SG|Paris St Germain|باريس سان جيرمان', 'Olympique de Marseille|OM|Marseille|مرسيليا', 'Olympique Lyonnais|OL|Lyon|ليون',
  'AS Monaco|Monaco|موناكو', 'LOSC Lille|Lille|LOSC|ليل', 'Stade Rennais|Rennes|رين', 'RC Lens|Lens|لانس', 'OGC Nice|Nice|نيس', 'Stade Brestois|Brest|بريست',
  'Stade de Reims|Reims|ريمس', 'RC Strasbourg|Strasbourg|ستراسبورغ', 'Toulouse FC|Toulouse|تولوز', 'Montpellier HSC|Montpellier|مونبلييه', 'FC Nantes|Nantes|نانت',
  'AJ Auxerre|Auxerre|أوكسير', 'Angers SCO|Angers|أنجيه', 'Le Havre AC|Le Havre|لوهافر', 'AS Saint-Étienne|Saint-Etienne|ASSE|Saint Etienne|سانت إتيان',
  'FC Lorient|Lorient|لوريان', 'Paris FC|باريس إف سي', 'FC Metz|Metz|ميتز', 'Girondins de Bordeaux|Bordeaux|بوردو',
  // England
  'Manchester City|Man City|Man. City|مانشستر سيتي', 'Manchester United|Man United|Man Utd|Man. United|مانشستر يونايتد', 'Liverpool|ليفربول', 'Arsenal|آرسنال|أرسنال',
  'Chelsea|تشيلسي', 'Tottenham Hotspur|Tottenham|Spurs|توتنهام', 'Newcastle United|Newcastle|نيوكاسل', 'Aston Villa|أستون فيلا', 'West Ham United|West Ham|وست هام',
  'Brighton & Hove Albion|Brighton|برايتون', 'Everton|إيفرتون', 'Fulham|فولهام', 'Crystal Palace|كريستال بالاس', 'Wolverhampton Wanderers|Wolves|Wolverhampton|وولفرهامبتون',
  'Brentford|برينتفورد', 'Nottingham Forest|Nottingham|Forest|نوتنغهام فورست', 'AFC Bournemouth|Bournemouth|بورنموث', 'Leicester City|Leicester|ليستر سيتي',
  'Leeds United|Leeds|ليدز يونايتد', 'Sunderland|سندرلاند', 'Burnley|بيرنلي', 'Southampton|ساوثهامبتون', 'Ipswich Town|Ipswich|إيبسويتش',
  // Spain
  'Real Madrid|ريال مدريد', 'FC Barcelona|Barcelona|Barça|Barca|Barcelone|برشلونة', 'Atlético Madrid|Atletico Madrid|Atlético de Madrid|Atletico|Atleti|أتلتيكو مدريد',
  'Sevilla|Séville|Seville|إشبيلية', 'Real Betis|Betis|ريال بيتيس', 'Real Sociedad|ريال سوسيداد', 'Athletic Club|Athletic Bilbao|Bilbao|أتلتيك بلباو',
  'Villarreal|فياريال', 'Valencia|Valence|فالنسيا', 'Girona|جيرونا', 'Celta Vigo|Celta|سيلتا فيغو', 'Osasuna|أوساسونا', 'Getafe|خيتافي', 'RCD Mallorca|Mallorca|Majorque|مايوركا',
  'Rayo Vallecano|Rayo|رايو فايكانو', 'Deportivo Alavés|Alaves|Alavés|ألافيس', 'Espanyol|إسبانيول', 'Las Palmas|لاس بالماس', 'Leganés|Leganes|ليغانيس',
  'Real Valladolid|Valladolid|بلد الوليد', 'Elche|إلتشي', 'Levante|ليفانتي', 'Real Oviedo|Oviedo|أوفييدو',
  // Italy
  'Juventus|Juve|يوفنتوس', 'Inter|Inter Milan|Internazionale|Inter Milano|إنتر ميلان|الإنتر', 'AC Milan|Milan|ميلان', 'Napoli|Naples|نابولي', 'AS Roma|Roma|Rome|روما',
  'Lazio|لاتسيو', 'Atalanta|أتالانتا', 'Fiorentina|فيورنتينا', 'Bologna|Bologne|بولونيا', 'Torino|Turin|تورينو', 'Udinese|أودينيزي', 'Genoa|جنوى', 'Como|كومو',
  'Cagliari|كالياري', 'Lecce|ليتشي', 'Parma|Parme|بارما', 'Hellas Verona|Verona|Vérone|فيرونا', 'Empoli|إمبولي', 'Monza|مونزا', 'Sassuolo|ساسولو', 'Pisa|Pise|بيزا', 'Cremonese|كريمونيزي',
  // Germany
  'Bayern Munich|Bayern|Bayern München|FC Bayern|Bayern Munchen|بايرن ميونخ', 'Borussia Dortmund|Dortmund|BVB|بوروسيا دورتموند|دورتموند',
  'Bayer Leverkusen|Leverkusen|باير ليفركوزن|ليفركوزن', 'RB Leipzig|Leipzig|لايبزيغ', 'Eintracht Frankfurt|Frankfurt|Francfort|آينتراخت فرانكفورت',
  'VfB Stuttgart|Stuttgart|شتوتغارت', 'VfL Wolfsburg|Wolfsburg|فولفسبورغ', 'Borussia Mönchengladbach|Gladbach|Mönchengladbach|Monchengladbach|مونشنغلادباخ',
  'SC Freiburg|Freiburg|Fribourg|فرايبورغ', 'TSG Hoffenheim|Hoffenheim|هوفنهايم', 'Werder Bremen|Bremen|Brême|فيردر بريمن', 'FC Augsburg|Augsburg|أوغسبورغ',
  'Union Berlin|يونيون برلين', 'Mainz 05|Mainz|Mayence|ماينز', 'FC Heidenheim|Heidenheim|هايدنهايم', 'FC St. Pauli|St. Pauli|St Pauli|سانت باولي',
  '1. FC Köln|Köln|Koln|Cologne|كولن', 'Hamburger SV|Hamburg|HSV|Hambourg|هامبورغ', 'Schalke 04|Schalke|شالكه',
  // Portugal, Netherlands, Belgium, Scotland, Greece and the rest of Europe
  'Benfica|SL Benfica|بنفيكا', 'FC Porto|Porto|بورتو', 'Sporting CP|Sporting|Sporting Lisbon|Sporting Lisbonne|سبورتينغ لشبونة', 'SC Braga|Braga|براغا', 'Vitória Guimarães|Vitoria Guimaraes|Guimarães|غيماريش',
  'Ajax|AFC Ajax|Ajax Amsterdam|أياكس', 'PSV Eindhoven|PSV|آيندهوفن', 'Feyenoord|فينورد', 'AZ Alkmaar|AZ|ألكمار', 'FC Twente|Twente|تفينتي', 'FC Utrecht|Utrecht|أوتريخت',
  'Club Brugge|Club Bruges|Bruges|Brugge|كلوب بروج', 'Anderlecht|RSC Anderlecht|أندرلخت', 'Royal Antwerp|Antwerp|Anvers|أنتويرب', 'KRC Genk|Genk|غينك', 'Union Saint-Gilloise|Union SG|يونيون سان جيلواز', 'Standard Liège|Standard Liege|Standard|ستاندار لييج',
  'Celtic|سلتيك', 'Rangers|رينجرز', 'Olympiacos|Olympiakos|أولمبياكوس', 'Panathinaikos|باناثينايكوس', 'PAOK|باوك', 'AEK Athens|AEK|أيك أثينا',
  'Galatasaray|غلطة سراي|جالاتاسراي', 'Fenerbahçe|Fenerbahce|فنربخشة', 'Beşiktaş|Besiktas|بشكتاش', 'Trabzonspor|طرابزون سبور', 'Başakşehir|Basaksehir|باشاك شهير',
  'Red Bull Salzburg|Salzburg|Salzbourg|سالزبورغ', 'Sturm Graz|شتورم غراتس', 'Shakhtar Donetsk|Shakhtar|شاختار دونيتسك', 'Dynamo Kyiv|Dynamo Kiev|دينامو كييف',
  'Red Star Belgrade|Crvena Zvezda|Étoile rouge de Belgrade|النجم الأحمر', 'Partizan|بارتيزان', 'Dinamo Zagreb|دينامو زغرب', 'Hajduk Split|هايدوك سبليت',
  'FC Copenhagen|Copenhagen|FC København|Copenhague|كوبنهاغن', 'Young Boys|BSC Young Boys|يونغ بويز', 'FC Basel|Basel|Bâle|بازل', 'Slavia Prague|Slavia Praha|Slavia|سلافيا براغ',
  'Sparta Prague|Sparta Praha|سبارتا براغ', 'Ferencváros|Ferencvaros|فرينكفاروش', 'Legia Warsaw|Legia Warszawa|Legia|ليغيا وارسو', 'Lech Poznań|Lech Poznan|ليخ بوزنان',
  'Raków Częstochowa|Rakow|راكوف', 'Jagiellonia Białystok|Jagiellonia|ياغيلونيا', 'Bodø/Glimt|Bodo Glimt|Bodø Glimt|بودو غليمت', 'Malmö FF|Malmo|Malmö|مالمو', 'FC Midtjylland|Midtjylland|ميتيلاند',
  'Qarabağ|Qarabag|قره باغ', 'Ludogorets|لودوغوريتس', 'CFR Cluj|كلوج', 'FCSB|Steaua|ستيوا بوخارست',
  // Saudi Arabia, Qatar, Emirates and the Gulf
  'Al Hilal|Al-Hilal|Hilal|الهلال', 'Al Nassr|Al-Nassr|Al Nasr Riyadh|Nassr|النصر', 'Al Ittihad|Al-Ittihad|Ittihad|Al Ittihad Jeddah|الاتحاد', 'Al Ahli|Al-Ahli|Al Ahli Jeddah|Ahli Jeddah|الأهلي السعودي',
  'Al Shabab|Al-Shabab|الشباب', 'Al Ettifaq|Al-Ettifaq|Ettifaq|الاتفاق', 'Al Taawoun|Al-Taawoun|Taawoun|التعاون', 'Al Fateh|Al-Fateh|الفتح', 'Al Fayha|Al-Fayha|الفيحاء',
  'Al Raed|Al-Raed|الرائد', 'Al Khaleej|Al-Khaleej|الخليج', 'Al Qadsiah|Al-Qadsiah|Al Qadisiyah|القادسية', 'Al Kholood|Al-Kholood|الخلود', 'Al Okhdood|Al-Okhdood|الأخدود',
  'Al Riyadh|Al-Riyadh|الرياض', 'Damac|Damak|ضمك', 'Al Wehda|Al-Wehda|الوحدة', 'Al Orobah|Al-Orobah|العروبة', 'Al Najmah|Al-Najmah|النجمة', 'Al Hazem|Al-Hazem|الحزم', 'Neom|نيوم',
  'Al Sadd|Al-Sadd|السد', 'Al Duhail|Al-Duhail|الدحيل', 'Al Rayyan|Al-Rayyan|الريان', 'Al Gharafa|Al-Gharafa|الغرافة', 'Al Arabi|Al-Arabi|العربي', 'Al Wakrah|Al-Wakrah|الوكرة',
  'Al Ain|Al-Ain|العين', 'Al Wahda|Al-Wahda Abu Dhabi|الوحدة الإماراتي', 'Al Jazira|Al-Jazira|الجزيرة', 'Shabab Al Ahli|Shabab Al-Ahli|شباب الأهلي', 'Sharjah|Al Sharjah|الشارقة', 'Al Wasl|Al-Wasl|الوصل',
  'Al Kuwait|Kuwait SC|نادي الكويت', 'Al Qadsia|Qadsia|القادسية الكويتي', 'Al Faisaly|Al-Faisaly|الفيصلي', 'Al Wehdat|Al-Wehdat|الوحدات', 'Al Shorta|Al-Shorta|الشرطة', 'Al Zawraa|Al-Zawraa|الزوراء', 'Al Quwa Al Jawiya|Air Force Club|القوة الجوية',
  // Egypt and the Maghreb
  'Al Ahly|Al-Ahly|Ahly|Al Ahly SC|Al Ahly Cairo|الأهلي|الأهلي المصري', 'Zamalek|Al Zamalek|الزمالك', 'Pyramids FC|Pyramids|بيراميدز', 'Al Masry|Al-Masry|المصري',
  'Ismaily|الإسماعيلي', 'Future FC|Modern Sport|مودرن سبورت', 'Ceramica Cleopatra|سيراميكا كليوباترا', 'Smouha|سموحة', 'ENPPI|إنبي',
  'Wydad Casablanca|Wydad|WAC|Wydad AC|الوداد|الوداد الرياضي', 'Raja Casablanca|Raja|RCA|Raja CA|الرجاء|الرجاء الرياضي', 'AS FAR|FAR Rabat|FAR|الجيش الملكي',
  'RS Berkane|Berkane|Renaissance Berkane|نهضة بركان', 'FUS Rabat|FUS|الفتح الرباطي', 'Maghreb de Fès|MAS Fès|MAS|المغرب الفاسي', 'Hassania Agadir|HUSA|حسنية أكادير',
  'Ittihad Tanger|IRT|Tanger|اتحاد طنجة', 'Olympic Safi|OCS|أولمبيك آسفي', 'Difaâ El Jadida|DHJ|الدفاع الحسني الجديدي', 'Moghreb Tétouan|MAT|المغرب التطواني',
  'MC Alger|MCA|Mouloudia Alger|Mouloudia|مولودية الجزائر', 'USM Alger|USMA|اتحاد الجزائر', 'CR Belouizdad|CRB|Belouizdad|شباب بلوزداد', 'JS Kabylie|JSK|Kabylie|شبيبة القبائل',
  'ES Sétif|ES Setif|Sétif|وفاق سطيف', 'CS Constantine|CSC|Constantine|شباب قسنطينة', 'MC Oran|MCO|مولودية وهران', 'Paradou AC|Paradou|نادي بارادو', 'USM Khenchela|اتحاد خنشلة',
  'Espérance de Tunis|Esperance|EST|Espérance|Esperance Tunis|الترجي|الترجي الرياضي', 'Club Africain|النادي الإفريقي', 'Étoile du Sahel|Etoile du Sahel|ESS Sousse|Étoile sportive du Sahel|النجم الساحلي',
  'CS Sfaxien|CSS|Sfaxien|النادي الصفاقسي', 'US Monastir|USM Monastir|الاتحاد المنستيري', 'Stade Tunisien|الملعب التونسي',
  'Mamelodi Sundowns|Sundowns|صن داونز', 'TP Mazembe|Mazembe|مازيمبي', 'Al Hilal Omdurman|الهلال السوداني', 'Al Merrikh|المريخ', 'Orlando Pirates|أورلاندو بايريتس', 'Simba SC|Simba|سيمبا', 'Young Africans|Yanga|يانغ أفريكانز',
  // The Americas
  'Flamengo|فلامنغو', 'Palmeiras|بالميراس', 'Corinthians|كورينثيانز', 'São Paulo|Sao Paulo|ساو باولو', 'Fluminense|فلومينينسي', 'Botafogo|بوتافوغو', 'Santos|سانتوس', 'Grêmio|Gremio|غريميو', 'Internacional|إنترناسيونال', 'Atlético Mineiro|Atletico Mineiro|أتلتيكو مينيرو',
  'Boca Juniors|Boca|بوكا جونيورز', 'River Plate|River|ريفر بليت', 'Racing Club|Racing|راسينغ', 'Independiente|إندبندينتي',
  'Club América|America|أمريكا', 'Chivas|Guadalajara|غوادالاخارا', 'Monterrey|مونتيري', 'Tigres|Tigres UANL|تيغريس', 'Cruz Azul|كروز أزول',
  'Inter Miami|إنتر ميامي', 'LA Galaxy|Los Angeles Galaxy|لوس أنجلوس غالاكسي', 'Los Angeles FC|LAFC|لوس أنجلوس إف سي', 'Seattle Sounders|Seattle|سياتل ساوندرز', 'CF Montréal|Montreal|مونتريال',
];

/** Words that name a club's form, not the club: left out to compare (`FC Barcelona`, `Barcelona`). */
const FORM_WORDS = new Set(['fc', 'cf', 'sc', 'ac', 'afc', 'cd', 'ud', 'sd', 'rc', 'sl', 'sv', 'vfl', 'vfb', 'tsg', 'bsc', 'ssc', 'club', 'calcio', 'futbol', 'football', 'fk', 'nk', 'sk', 'if', 'bk', 'cp', 'de', 'the', 'nadi', 'نادي']);

/** A side's words as compared: no accents, no club form, Arabic letters written one way, no leading `ال`. */
export function sideKey(side: string) {
  const words = side.normalize('NFKD').replace(/[̀-ًͯ-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ß/g, 'ss').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean)
    .map((word) => word.length > 3 && word.startsWith('ال') ? word.slice(2) : word);
  const kept = words.filter((word) => !FORM_WORDS.has(word));
  return (kept.length ? kept : words).join(' ');
}

let index: Map<string, string> | null = null;
function teams() {
  if (index) return index;
  index = new Map();
  for (const line of TEAMS) {
    const names = line.split('|');
    const key = sideKey(names[0]!);
    // The first team listed under a name keeps it: `Al Ahli` (Saudi) and `Al Ahly` (Egypt) are told apart by their own forms.
    for (const name of names) { const alias = sideKey(name); if (alias && !index.has(alias)) index.set(alias, key); }
  }
  return index;
}

/** How many teams the list knows (for its tests). */
export const knownTeamCount = () => TEAMS.length;

/**
 * The team a side names, as a stable key: the listed team when the list knows it (`PSG`, `Paris SG`,
 * `باريس سان جيرمان` → one key), else the side's own words. Youth and women's sides keep their mark.
 */
export function teamKey(side: string) {
  const words = sideKey(side);
  const mark = /\b(u\d{2}|women|femmes?|feminin\w*|w)\b/.exec(words)?.[1];
  const base = mark ? words.replace(new RegExp(`\\b${mark}\\b`), '').replace(/\s+/g, ' ').trim() : words;
  const known = teams().get(base);
  return (known ?? base) + (mark ? ` ${mark}` : '');
}

/** True when the list knows the side. */
export const isKnownTeam = (side: string) => teams().has(sideKey(side));
