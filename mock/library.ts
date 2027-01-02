// Everything here is made up: the artists, the records and the songs.

export interface Song {
  id: string; title: string; album: string; albumId: string; artist: string; artistId: string; coverArt?: string
  track: number; discNumber: number; year: number; genre: string; duration: number; size: number; suffix: string; contentType: string
  bitRate: number; samplingRate: number; bitDepth: number; created: string; type: 'music'; isDir: false
  displayArtist?: string; artists?: { id: string; name: string }[]; contributors?: { role: string; artist: { id: string; name: string } }[]
}
export interface Album {
  id: string; name: string; artist: string; artistId: string; coverArt?: string; songCount: number; duration: number
  year: number; genre: string; created: string; song: Song[]
}

/** Songs with several people on them. `as` is how the file names them, and `made` who produced it. */
const shared: { [title: string]: { as?: string; with?: string[]; made?: string } } = {
  'Tailwind': { as: 'Pavo Lindqvarn & Nima Solterra', with: ['Nima Solterra'] }, 'Puddle Atlas': { as: 'Pavo Lindqvarn & Nima Solterra', with: ['Nima Solterra'] },
  'Dynamo': { as: 'Pavo Lindqvarn, Nima Solterra & Ines Quillfeather', with: ['Nima Solterra', 'Ines Quillfeather'] }, 'Cherry Cherry Bell': { as: 'Nima Solterra feat. Pavo Lindqvarn', with: ['Pavo Lindqvarn'] },
  'Tokens': { made: 'Teodor Brask' }, 'Fluorescent': { made: 'Teodor Brask' },
}

type Record = [artist: string, album: string, year: number, genre: string, cover: string | null, songs: string]

const records: Record[] = [
  ['Tamsin Verloren', 'Paper Harbour', 2021, 'Folk', 'harbour', 'Folding the Sea|Paper Harbour|A Letter Without Vowels|Gulls Over the Chandlery|The Rope Walk|Lantern Tax|Seven Knots|Someone Else’s Anchor|Goodnight, Breakwater'],
  ['The Quiet Ledger', 'Nineteen Small Fires', 2023, 'Indie', 'fires', 'Kindling|Nineteen Small Fires|Matchbox Handwriting|The Smoke Has Manners|Ash Wednesday Discount|Borrowed Chimney|Warm Hands, Bad News|Ember Accountant|Put It Out|Cold Grate|What the Bucket Knew'],
  ['Oskar Vindelrot', 'Gravel & Honey', 2017, 'Americana', 'honey', 'Gravel Road Etiquette|Honey, the Truck Won’t Start|Three Fields Over|Beeswax|Dry Creek Choir|The Fence Remembers|Sorghum|Long Way to the Mailbox'],
  ['Nima Solterra', 'Lemon Arcade', 2024, 'Pop', 'lemon', 'Insert Coin|Lemon Arcade|High Score Heart|Fluorescent|Cherry Cherry Bell|Escalator Kiss|Tokens|Continue? 9, 8, 7|Neon on My Good Shoes|Closing Time at the Claw Machine'],
  ['Halftide Society', 'Low Water Dances', 2014, 'Ambient', 'lowwater', 'Mudflat Waltz|Low Water Dances|The Samphire Pickers|Tide Table, Page Nine|A Heron Considers It|Causeway|Wading Song|Slack'],
  ['Halftide Society', 'High Water, Low Lights', 2020, 'Ambient', 'highwater', 'Flood Warning (Gentle)|Low Lights|Sandbag Lullaby|The Upstairs Rooms|Harbour Office, 4 a.m.|Drift Net|Everything Floats a Little'],
  ['Brindle Foss', 'Postcards from the Attic', 2012, 'Folk', 'postcards', 'Dear Whoever Lives Here Now|Postcards from the Attic|Moth Season|A Trunk Full of Aprils|Your Handwriting Leans|Wish You Were Quieter|Second Class Stamp|Rafters'],
  ['Ilse Marenkamp', 'Winterkleid', 2019, 'Classical', 'winter', 'Erster Schnee|Winterkleid|Eisblumen am Küchenfenster|Der lange Flur|Handschuhe|Stille Post|Märzlicht'],
  ['Copper Allotment', 'Brass for Breakfast', 2016, 'Jazz', 'brass', 'Toast and Trombones|Brass for Breakfast|Marmalade Shuffle|Two Eggs, One Tuba|The Kettle Solo|Crumbs|Polish Day|Late for the Parade|Leftover Fanfare'],
  ['月島トラム', '月の電車', 2022, 'Electronic', 'train', '終電のあと|月の電車|窓際の席|小さな改札|雨のホーム|乗り換え|朝までの駅'],
  ['Fenwick Orrery', 'Planets I Have Owed', 2018, 'Progressive', 'planets', 'Overture for a Small Moon|Planets I Have Owed|Rent on Saturn|The Asteroid Clerk|Perihelion, Regrettably|Orbit, Orbit, Orbit|A Comet’s Apology|Heliopause'],
  ['Marguerite Sable', 'La chambre verte', 2015, 'Chanson', 'verte', 'La chambre verte|Rideaux tirés|Un été de papier peint|L’escalier bavard|Café froid|Fenêtre sur rien|Mon voisin l’accordéon|Dernière lampe'],
  ['Dogwood Telegraph', 'Wires', 2013, 'Post-rock', 'wires', 'Pole to Pole|Wires|Forty Starlings|Dial Tone Prayer|The Lineman’s Dog|Static in the Orchard|Stop. Stop. Stop.|Signal'],
  ['Selkirk & Daughters', 'Two Rivers, One Coat', 2011, 'Folk', 'rivers', 'Two Rivers, One Coat|Buttons|The Ferryman’s Receipt|Wool and Water|Ettrick in the Rain|Pocket Bridge|Darning Song|Hand Me Down'],
  ['Pavo Lindqvarn', 'Bicycle Weather', 2022, 'Indie', 'bicycle', 'Bicycle Weather|Tailwind|The Good Hill|Bell, No Brakes|Puddle Atlas|Dynamo|Chain Oil Sunday|Älven, senare|Home Before the Rain'],
  ['The Umbrella Hours', 'Slow Elevator', 2024, 'Soul', 'elevator', 'Going Up|Slow Elevator|Mezzanine|Between Floors|Hold the Door|Fourth Floor: Regret|Penthouse Blues|Capacity Eight Persons|Going Down'],
  ['Odalys Kerrigan', 'Salt on the Piano', 2020, 'Jazz', 'piano', 'Salt on the Piano|Left Hand, Right Hand|The Tuner Never Came|Felt|Middle C Is Sticking|Blue Lid|A Bench for Two|Encore for the Cleaner'],
  ['Tamsin Verloren', 'Ferry Songs', 2025, 'Folk', 'ferry', 'Last Boat|Ferry Songs|Car Deck Choir|The Cafe Closes at Nine|Port Side|Rust Is a Kind of Weather|Lights of the Other Town|Gangway'],
  ['Brindle Foss', 'Attic Tapes', 2009, 'Folk', null, 'the slow one|the other slow one|untitled (kettle)|song for a borrowed guitar|door open'],
  ['The Quiet Ledger', 'Interest', 2025, 'Indie', 'interest', 'Interest I|Interest II|Interest III|Interest IV'],
]

function seeded(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

export function makeLibrary(extraSongs = 0): Album[] {
  const rnd = seeded(7)
  const artists = new Map<string, string>()
  const all = [...records]
  for (const r of records) if (!artists.has(r[0])) artists.set(r[0], `ar-${artists.size + 1}`)
  // For trying a big library: more records of the same people.
  for (let n = 1; extraSongs > 0; n++) for (const r of records) {
    if (extraSongs <= 0) break
    const titles = r[5].split('|').map((t) => `${t}, take ${n}`)
    all.push([r[0], `${r[1]}, volume ${n + 1}`, 1970 + (n % 50), r[3], r[4], titles.join('|')])
    extraSongs -= titles.length
  }
  return all.map(([artist, name, year, genre, cover, titles], i) => {
    const artistId = artists.get(artist) ?? `ar-${artists.size + 1}`
    artists.set(artist, artistId)
    const id = `al-${i + 1}`
    // The newest records came in last.
    const created = new Date(Date.UTC(2026, 11, 20) - ((i * 7919) % 400) * 86400e3).toISOString()
    const isTape = cover === null, isShort = name === 'Interest'
    const person = (name: string) => { const id = artists.get(name) ?? `ar-${artists.size + 1}`; artists.set(name, id); return { id, name } }
    const song = titles.split('|').map((title, t): Song => {
      const duration = isShort ? 6 : 95 + Math.floor(rnd() * 190)
      return {
        id: `so-${i + 1}-${t + 1}`, title, album: name, albumId: id, artist, artistId, ...(cover ? { coverArt: id } : {}), track: t + 1, discNumber: 1, year, genre, duration,
        size: isTape ? duration * 16000 : duration * 88200, suffix: isTape ? 'wma' : 'flac', contentType: isTape ? 'audio/x-ms-wma' : 'audio/flac',
        bitRate: isTape ? 128 : 706, samplingRate: 44100, bitDepth: isTape ? 0 : 16, created, type: 'music', isDir: false,
        ...(shared[title]?.with ? { displayArtist: shared[title].as!, artists: [{ id: artistId, name: artist }, ...shared[title].with.map(person)] } : {}),
        ...(shared[title]?.made ? { contributors: [{ role: 'producer', artist: person(shared[title].made) }] } : {}),
      }
    })
    return { id, name, artist, artistId, ...(cover ? { coverArt: id } : {}), songCount: song.length, duration: song.reduce((a, s) => a + s.duration, 0), year, genre, created, song }
  })
}
export const coverOf = (albumId: string) => records[(Number(albumId.slice(3)) - 1) % records.length]?.[4] ?? null
