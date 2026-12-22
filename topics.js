/*
 * Classic Trivial Pursuit Auto-Topic Question Packs & OpenTDB Live Fetcher
 *
 * Covers all 6 classic Trivial Pursuit: Digital Choice master categories:
 *   1 = Sports & Leisure (Orange)
 *   2 = People & Places  (Blue)
 *   3 = History          (Yellow)
 *   4 = Entertainment    (Pink)
 *   5 = Science & Nature (Green)
 *   6 = Wild             (Purple)
 */

export const CLASSIC_TOPICS_OFFLINE = [
  // --- 1: Sports & Leisure ---
  {
    name: "World Sports",
    master: 1,
    sub: "Classic",
    questions: [
      { q: "How many players per team are on the pitch in soccer?", a: "11" },
      { q: "Which sport uses a shuttlecock?", a: "Badminton" },
      { q: "In tennis, what term means a score of zero?", a: "Love" },
      { q: "How many points is a touchdown worth in American football?", a: "6 points" },
      { q: "Which country invented modern ice hockey?", a: "Canada" },
      { q: "How many holes are on a standard championship golf course?", a: "18" },
      { q: "What is the regulation height of a basketball hoop in feet?", a: "10 feet" },
      { q: "Which Grand Slam tennis tournament is played on grass?", a: "Wimbledon" },
      { q: "In baseball, how many strikes make an out?", a: "3" },
      { q: "What martial art's name means 'empty hand' in Japanese?", a: "Karate" },
    ],
  },
  {
    name: "Olympics",
    master: 1,
    sub: "Classic",
    questions: [
      { q: "In which city were the first modern Olympic Games held in 1896?", a: "Athens" },
      { q: "How many interlocking rings appear on the Olympic flag?", a: "5" },
      { q: "Which Jamaican sprinter holds the 100m world record at 9.58s?", a: "Usain Bolt" },
      { q: "Which American swimmer won 23 Olympic gold medals?", a: "Michael Phelps" },
      { q: "In what country were the first Winter Olympics held in 1924?", a: "France (Chamonix)" },
      { q: "How long is an Olympic marathon in miles, approximately?", a: "26.2 miles (42.2 km)" },
      { q: "What metal is mostly inside a modern Olympic gold medal?", a: "Silver (gold-plated)" },
      { q: "Which city hosted the 2012 Summer Olympics?", a: "London" },
      { q: "How many events make up the Olympic decathlon?", a: "10" },
      { q: "Which sport uses a heavy granite stone slid on ice?", a: "Curling" },
    ],
  },

  // --- 2: People & Places ---
  {
    name: "World Geo",
    master: 2,
    sub: "Classic",
    questions: [
      { q: "What is the capital city of Hungary?", a: "Budapest" },
      { q: "Which river flows through Vienna, Bratislava, and Budapest?", a: "The Danube" },
      { q: "What is the largest hot desert in the world?", a: "The Sahara" },
      { q: "What is the smallest independent country in the world by area?", a: "Vatican City" },
      { q: "Which mountain range separates Europe from Asia?", a: "The Ural Mountains" },
      { q: "Which African country is home to the Serengeti National Park?", a: "Tanzania" },
      { q: "What is the longest river in South America?", a: "The Amazon" },
      { q: "Which strait separates Spain from Morocco?", a: "Strait of Gibraltar" },
      { q: "What is the highest mountain in North America?", a: "Denali" },
      { q: "Which ocean is the deepest on Earth?", a: "The Pacific Ocean" },
    ],
  },
  {
    name: "Capitals",
    master: 2,
    sub: "Classic",
    questions: [
      { q: "What is the capital of Australia?", a: "Canberra" },
      { q: "What is the capital of Canada?", a: "Ottawa" },
      { q: "What is the capital of Brazil?", a: "Brasilia" },
      { q: "What is the capital of Japan?", a: "Tokyo" },
      { q: "What is the capital of Iceland?", a: "Reykjavik" },
      { q: "What is the capital of Egypt?", a: "Cairo" },
      { q: "What is the capital of South Korea?", a: "Seoul" },
      { q: "What is the capital of Argentina?", a: "Buenos Aires" },
      { q: "What is the capital of Norway?", a: "Oslo" },
      { q: "What is the capital of Thailand?", a: "Bangkok" },
    ],
  },

  // --- 3: History ---
  {
    name: "World Hist",
    master: 3,
    sub: "Classic",
    questions: [
      { q: "In what year did the Berlin Wall fall?", a: "1989" },
      { q: "Who invented the European movable-type printing press?", a: "Johannes Gutenberg" },
      { q: "Which empire built Machu Picchu in the 15th century?", a: "The Inca Empire" },
      { q: "What 1215 English charter limited the power of the king?", a: "Magna Carta" },
      { q: "In what year did Christopher Columbus first reach the Americas?", a: "1492" },
      { q: "Which treaty formally ended World War I in 1919?", a: "Treaty of Versailles" },
      { q: "Who was the first woman to win a Nobel Prize?", a: "Marie Curie" },
      { q: "In which city was Archduke Franz Ferdinand assassinated in 1914?", a: "Sarajevo" },
      { q: "What ancient trade network connected China to the Mediterranean?", a: "The Silk Road" },
      { q: "In what year did the Titanic sink?", a: "1912" },
    ],
  },
  {
    name: "Ancient Era",
    master: 3,
    sub: "Classic",
    questions: [
      { q: "Which ancient wonder stood in the harbor of Alexandria?", a: "The Lighthouse of Alexandria" },
      { q: "Who was the Macedonian king who conquered the Persian Empire?", a: "Alexander the Great" },
      { q: "What writing system used wedge-shaped marks in Mesopotamia?", a: "Cuneiform" },
      { q: "Which volcano buried Pompeii in 79 AD?", a: "Mount Vesuvius" },
      { q: "Who was the last active ruler of the Ptolemaic Kingdom of Egypt?", a: "Cleopatra" },
      { q: "What stone helped scholars decipher Egyptian hieroglyphs?", a: "The Rosetta Stone" },
      { q: "Which Greek philosopher taught Alexander the Great?", a: "Aristotle" },
      { q: "What Carthaginian general crossed the Alps with war elephants?", a: "Hannibal" },
      { q: "Which Roman emperor legalized Christianity with the Edict of Milan?", a: "Constantine I" },
      { q: "Which ancient civilization built the Parthenon?", a: "Ancient Greece (Athens)" },
    ],
  },

  // --- 4: Entertainment ---
  {
    name: "Classic Film",
    master: 4,
    sub: "Classic",
    questions: [
      { q: "Who directed Jurassic Park and Schindler's List?", a: "Steven Spielberg" },
      { q: "In what year was the original Star Wars movie released?", a: "1977" },
      { q: "Which movie won the first Best Picture Oscar in 1929?", a: "Wings" },
      { q: "What is the name of the fictional African nation in Black Panther?", a: "Wakanda" },
      { q: "Who composed the iconic score for Jaws and Star Wars?", a: "John Williams" },
      { q: "Which 1994 film stars Tim Robbins as Andy Dufresne?", a: "The Shawshank Redemption" },
      { q: "What is the name of the computer in 2001: A Space Odyssey?", a: "HAL 9000" },
      { q: "Which Studio Ghibli film won the 2003 Oscar for Best Animated Feature?", a: "Spirited Away" },
      { q: "Who directed The Godfather trilogy?", a: "Francis Ford Coppola" },
      { q: "What is the highest-grossing film directed by James Cameron?", a: "Avatar" },
    ],
  },
  {
    name: "Music Hits",
    master: 4,
    sub: "Classic",
    questions: [
      { q: "Which British rock band released Abbey Road in 1969?", a: "The Beatles" },
      { q: "Who is known as the 'King of Pop'?", a: "Michael Jackson" },
      { q: "Which band recorded the 1975 rock opera 'Bohemian Rhapsody'?", a: "Queen" },
      { q: "How many keys are on a standard full-size piano?", a: "88" },
      { q: "Which classical composer wrote the Fifth Symphony while going deaf?", a: "Ludwig van Beethoven" },
      { q: "What instrument does a luthiery craftsperson mainly build?", a: "Stringed instruments" },
      { q: "Which Swedish pop group won Eurovision in 1974 with 'Waterloo'?", a: "ABBA" },
      { q: "Who released the best-selling album 'Thriller' in 1982?", a: "Michael Jackson" },
      { q: "Which singer is nicknamed 'The Boss'?", a: "Bruce Springsteen" },
      { q: "How many strings does a standard concert violin have?", a: "4" },
    ],
  },

  // --- 5: Science & Nature ---
  {
    name: "Space",
    master: 5,
    sub: "Classic",
    questions: [
      { q: "Which planet is known as the Red Planet?", a: "Mars" },
      { q: "What is the largest planet in our Solar System?", a: "Jupiter" },
      { q: "Which spacecraft landed the first humans on the Moon in 1969?", a: "Apollo 11" },
      { q: "Roughly how many minutes does sunlight take to reach Earth?", a: "About 8 minutes" },
      { q: "Which planet has the most prominent ring system?", a: "Saturn" },
      { q: "What is the closest star to Earth after the Sun?", a: "Proxima Centauri" },
      { q: "Which planet rotates on its side at roughly 98 degrees?", a: "Uranus" },
      { q: "What is the name of Saturn's largest moon?", a: "Titan" },
      { q: "Which space telescope launched in 1990 orbits Earth?", a: "Hubble Space Telescope" },
      { q: "What force keeps planets in orbit around the Sun?", a: "Gravity" },
    ],
  },
  {
    name: "Nature & Sci",
    master: 5,
    sub: "Classic",
    questions: [
      { q: "What is the chemical symbol for gold?", a: "Au" },
      { q: "Which gas makes up about 78% of Earth's atmosphere?", a: "Nitrogen" },
      { q: "What is the hardest naturally occurring mineral on Earth?", a: "Diamond" },
      { q: "How many bones are in an adult human body?", a: "206" },
      { q: "What is the fastest land animal?", a: "The cheetah" },
      { q: "Which organ pumps blood throughout the human body?", a: "The heart" },
      { q: "What process do plants use to convert sunlight into food?", a: "Photosynthesis" },
      { q: "What is the boiling point of water at sea level in Celsius?", a: "100 degrees C" },
      { q: "Which mammal is capable of true sustained flight?", a: "The bat" },
      { q: "What is the atomic number of carbon?", a: "6" },
    ],
  },

  // --- 6: Wild ---
  {
    name: "Tech & Mix",
    master: 6,
    sub: "Classic",
    questions: [
      { q: "What does CPU stand for in computing?", a: "Central Processing Unit" },
      { q: "How many bits are in one byte?", a: "8" },
      { q: "Which company launched the original Game Boy in 1989?", a: "Nintendo" },
      { q: "In binary, what decimal number is 1010?", a: "10" },
      { q: "What does HTTP stand for?", a: "HyperText Transfer Protocol" },
      { q: "Who co-founded Microsoft alongside Bill Gates?", a: "Paul Allen" },
      { q: "What does USB stand for?", a: "Universal Serial Bus" },
      { q: "Which programming language was created by Guido van Rossum?", a: "Python" },
      { q: "What color is the 'G' in the classic RGB color model?", a: "Green" },
      { q: "How many megabytes are in 1 gigabyte (decimal SI)?", a: "1,000 MB" },
    ],
  },
  {
    name: "Food & Arts",
    master: 6,
    sub: "Classic",
    questions: [
      { q: "Who painted the Mona Lisa?", a: "Leonardo da Vinci" },
      { q: "Which country is the origin of the dish goulash?", a: "Hungary" },
      { q: "What spice is the most expensive in the world by weight?", a: "Saffron" },
      { q: "Who painted 'The Starry Night' in 1889?", a: "Vincent van Gogh" },
      { q: "What is the main ingredient in traditional guacamole?", a: "Avocado" },
      { q: "Which Italian city is famous for inventing Neapolitan pizza?", a: "Naples" },
      { q: "What nut is used to make marzipan?", a: "Almond" },
      { q: "Who sculpted the marble statue of David in Florence?", a: "Michelangelo" },
      { q: "Which beverage is made by fermenting honey and water?", a: "Mead" },
      { q: "In what museum is the Mona Lisa displayed?", a: "The Louvre (Paris)" },
    ],
  },
];

/* Open Trivia Database (opentdb.com) mapping -> 6 Trivial Pursuit Digital Choice colors */
export const OPENTDB_TOPICS = [
  { id: 21, name: "Sports", master: 1, sub: "Auto Topic" },
  { id: 22, name: "Geography", master: 2, sub: "Auto Topic" },
  { id: 23, name: "History", master: 3, sub: "Auto Topic" },
  { id: 11, name: "Film", master: 4, sub: "Auto Topic" },
  { id: 12, name: "Music", master: 4, sub: "Auto Topic" },
  { id: 17, name: "Science", master: 5, sub: "Auto Topic" },
  { id: 18, name: "Computers", master: 5, sub: "Auto Topic" },
  { id: 9, name: "General", master: 6, sub: "Auto Topic" },
];

function decodeHtml(str) {
  const el = document.createElement("textarea");
  el.innerHTML = str;
  return el.value;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Auto-fetch fresh English trivia from Open Trivia Database (opentdb.com)
 * for all 6 classic Trivial Pursuit categories (respecting rate limits & 160-char limit).
 */
export async function fetchAutoTopicsFromOpenTDB(
  questionsPerTopic = 15,
  onProgress = () => {}
) {
  const out = [];
  const total = OPENTDB_TOPICS.length;

  for (let i = 0; i < total; i++) {
    const topic = OPENTDB_TOPICS[i];
    onProgress(i, total, `Fetching "${topic.name}" (${i + 1}/${total})...`);

    const url = `https://opentdb.com/api.php?amount=${Math.min(50, questionsPerTopic)}&category=${topic.id}&type=multiple`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`OpenTDB returned HTTP ${resp.status} for ${topic.name}`);
    const json = await resp.json();

    if (json.response_code === 5) {
      // Rate limited — wait 5.2s and retry once
      onProgress(i, total, `Rate-limited by OpenTDB; retrying "${topic.name}" in 5s...`);
      await sleep(5200);
      const retry = await fetch(url);
      const rjson = await retry.json();
      json.results = rjson.results || [];
    }

    const questions = [];
    for (const row of json.results || []) {
      const q = decodeHtml(row.question || "").replace(/\s+/g, " ").trim();
      const a = decodeHtml(row.correct_answer || "").replace(/\s+/g, " ").trim();
      if (q && a && q.length + a.length <= 160) {
        questions.push({ q, a });
      }
    }

    if (questions.length > 0) {
      out.push({
        name: topic.name,
        master: topic.master,
        sub: topic.sub,
        questions,
      });
    }

    // OpenTDB enforces 1 request per 5 seconds per IP
    if (i < total - 1) {
      onProgress(i + 1, total, `Loaded "${topic.name}" (${questions.length} Q). Waiting 5s for API rate limit...`);
      await sleep(5200);
    }
  }

  onProgress(total, total, `Fetched ${out.length} categories!`);
  return out;
}
