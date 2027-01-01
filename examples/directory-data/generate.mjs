// Generates the data of the directory example: the members, the organisations
// they belong to and the service offerings of these organisations, in the
// documents which the local server serves. A fixed seed gives the same files
// on each run. Usage: node examples/directory-data/generate.mjs [options]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export const DEFAULT_SIZES = {
  organisations: 200,
  members: 2000,
  offerings: 5000,
};
export const DEFAULT_SEED = 20250112;
/** Where the files are written: `data`, which is not committed. */
export const DEFAULT_DIR = resolve(HERE, 'data');

/** Terms of the members, of the organisations and of the DCAT catalogue. */
export const CONTEXT = {
  '@vocab': 'https://example.org/directory#',
  dcat: 'http://www.w3.org/ns/dcat#',
  dct: 'http://purl.org/dc/terms/',
  foaf: 'http://xmlns.com/foaf/0.1/',
  ldp: 'http://www.w3.org/ns/ldp#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
};

/** Terms of the catalogue a dataspace connector answers with. */
export const CONNECTOR_CONTEXT = {
  '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
  dcat: 'http://www.w3.org/ns/dcat#',
  dcterms: 'http://purl.org/dc/terms/',
  odrl: 'http://www.w3.org/ns/odrl/2/',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
};

/** The participant which answers for the offerings of the dataspace. */
const CONNECTOR_PARTICIPANT = 'did:example:directory-connector';
const CONNECTOR_CATALOGUE = 'directory-connector-catalogue';
/** Where a connector keeps what it knows of a dataset besides its DCAT terms. */
const CATEGORY = 'https://example.org/directory#category';

/**
 * How unevenly the values of a list are drawn: a random number raised to
 * `SKEW` is most of the time small, which draws the first values of a list,
 * the common ones, far more often than its last ones.
 */
const SKEW = 2.4;
/** How often a value is missing, and how often a text is a long one. */
const MISSING = {
  email: 0.08,
  city: 0.1,
  sector: 0.08,
  skills: 0.1,
  text: 0.12,
  category: 0.05,
  keywords: 0.08,
  date: 0.1,
  description: 0.08,
};
const LONG_TEXT = 0.07;
const LONG_TEXT_SENTENCES = 6;
const FIRST_YEAR = 2019;
const LAST_YEAR = 2026;

const FIRST_NAMES = [
  'Élodie',
  'Bartholomée',
  'Camille',
  'Aïcha',
  'José',
  'Maëlys',
  'Théo',
  'Núria',
  'Léa',
  'Moussa',
  'Chloé',
  'Antoine',
  'Fatoumata',
  'Yannick',
  'Inès',
  'Sébastien',
  'Agnès',
  'Marek',
  'Sonia',
  'Guillaume',
  'Naïma',
  'Rémi',
  'Salomé',
  'Tomasz',
  'Océane',
  'Ibrahim',
  'Clémence',
  'Nikola',
  'Amélie',
  'Tiago',
  'Rafaël',
  'Mina',
  'Arnaud',
  'Letícia',
  'Odile',
  'Kwame',
  'Perrine',
  'Mattéo',
  'Soraya',
  'Benoît',
];

const LAST_NAMES = [
  'Marchand',
  'Lefèvre',
  'Da Silva',
  'Ouedraogo',
  'Bénard',
  'Châtelet',
  'Moreau',
  'Rahmani',
  'Kowalski',
  'Fernández',
  'Grüber',
  'Tessier',
  'Ndiaye',
  'Paredes',
  'Rousseau',
  'Mbeki',
  'Delacroix',
  'Haddad',
  'Petitjean',
  'Amrani',
  'Vasseur',
  'Iglesias',
  'Brunet',
  'Okafor',
  'Menant',
  'Lemaître',
  'Traoré',
  'Sauvage',
  'Keller',
  'Bouchet',
  'Fontaine',
  'Quéré',
  'Rivière',
  'Diallo',
  'Chevalier',
  'Maréchal',
  'Perrin',
  'Guérin',
  'Lacroix',
  'Tanguy',
];

// The common values come first: they are the ones which are drawn most often.
const CITIES = [
  'Paris',
  'Lyon',
  'Marseille',
  'Toulouse',
  'Bordeaux',
  'Lille',
  'Nantes',
  'Rennes',
  'Strasbourg',
  'Montpellier',
  'Nîmes',
  'Besançon',
  'Saint-Étienne',
  'Le Havre',
  'Brest',
  'Ajaccio',
  'Bayonne',
  'Annecy',
  'Chambéry',
  'Málaga',
  'A Coruña',
  'Zürich',
  'Kraków',
  'São Paulo',
  'Montréal',
  'Bruxelles',
  'Genève',
  'Aarhus',
];

const SECTORS = [
  'Numérique',
  'Services',
  'Industrie',
  'Agriculture',
  'Éducation',
  'Santé',
  'Énergie',
  'Logistique',
  'Culture',
  'Associatif',
  'Artisanat',
  'Recherche',
];

const SKILLS = [
  'Développement web',
  'Gestion de projet',
  'Science des données',
  'Analyse métier',
  'Design de services',
  'Rédaction technique',
  'Accessibilité numérique',
  'Administration système',
  'Cybersécurité',
  'Comptabilité',
  'Droit des affaires',
  'Formation',
  'Médiation',
  'Menuiserie',
  'Électricité',
  'Maintenance industrielle',
  'Logistique',
  'Agriculture biologique',
  'Écologie',
  'Urbanisme',
  'Énergies renouvelables',
  'Soins infirmiers',
  'Assistance administrative',
  'Photographie',
];

const CATEGORIES = [
  'Conseil',
  'Développement logiciel',
  'Formation',
  'Données',
  'Infrastructure',
  'Design',
  'Communication',
  'Logistique',
  'Agriculture',
  'Énergie',
  'Santé',
  'Recherche',
  'Artisanat',
];

const KEYWORDS = [
  'accompagnement',
  'atelier',
  'audit',
  'automatisation',
  'base de données',
  'bilan',
  'cartographie',
  'cloud',
  'conformité',
  'coopération',
  'diagnostic',
  'écoconception',
  'étude',
  'formation',
  'gestion',
  'interopérabilité',
  'maintenance',
  'mise en réseau',
  'open data',
  'partage',
  'pédagogie',
  'prototype',
  'qualité',
  'réemploi',
  'sécurité',
  'souveraineté',
  'territoire',
  'transition',
  'usages',
  'veille',
  'accessibilité',
  'données ouvertes',
  'énergie solaire',
  'mobile',
  'multilingue',
  'circuit court',
  'temps réel',
  'API',
  'documentation',
  'logiciel libre',
];

// The words of the names of the organisations, which are invented.
const ORGANISATION_PREFIXES = [
  'Atelier',
  'Coopérative',
  'Laboratoire',
  'Cabinet',
  'Association',
  'Studio',
  'Groupe',
  'Maison',
  'Collectif',
  'Institut',
  'Entrepôt',
  'Ferme',
  'Réseau',
  'Pôle',
  'Compagnie',
];

const ORGANISATION_CORES = [
  'Verdier',
  'Boréal',
  'des Trois Vallées',
  'du Littoral',
  'Aubépine',
  'Souveraine',
  'des Cèdres',
  'Méridien',
  'Solidaire',
  'des Alizés',
  'Émeraude',
  'du Ponant',
  'des Lisières',
  'Arc-en-Ciel',
  'du Causse',
  'des Roseaux',
  'Cendrée',
  'des Hirondelles',
  'du Marais',
  'Volcan',
  'des Glaisières',
  'du Val',
  'des Genêts',
  'Aubier',
  'des Falaises',
  'du Bocage',
  'des Sources',
  'Orée',
  'des Galets',
  'du Plateau',
];

const ORGANISATION_SUFFIXES = [
  'Services',
  'Numérique',
  'Conseil',
  'Ingénierie',
  'Solutions',
  'Travaux',
  'Data',
  'Formation',
  'Logistique',
  'Énergie',
];

const MEMBER_SENTENCES = [
  'Travaille sur {skill} depuis {years} ans.',
  'Membre de {organisation}, disponible pour des missions autour de {skill}.',
  'Intervient à {city} et à distance autour de {skill}.',
  'Forme des débutants à {skill} et à {other}.',
  'A rejoint {organisation} après {years} ans dans le conseil.',
  'Curieux de tout ce qui touche à {skill} et à {other}, et de ce qui se construit en équipe.',
  'Tient à ce que son travail sur {skill} reste lisible par celles et ceux qui le reprennent.',
  'Anime des ateliers autour de {skill}, ouverts à tous les membres du réseau.',
];

const OFFERING_NOUNS = [
  'Accompagnement',
  'Formation',
  'Audit',
  'Atelier',
  'Mission',
  'Diagnostic',
  'Conception',
  'Maintenance',
  'Mise en place',
  'Appui',
];

const OFFERING_TOPICS = [
  'à la transition énergétique',
  "à l'accessibilité numérique",
  'des données ouvertes',
  'au réemploi des matériaux',
  'des équipes techniques',
  'à la gestion de projet',
  'des circuits courts',
  'à la souveraineté des données',
  'de la chaîne logistique',
  'à la cybersécurité',
  'des outils de coopération',
  'à la maintenance industrielle',
  'du design de services',
  'à la comptabilité des associations',
  "de l'irrigation raisonnée",
  'de la médiation numérique',
  'à la sobriété des usages',
  'des bâtiments tertiaires',
  'à la qualité de vie au travail',
  'de la veille réglementaire',
];

const OFFERING_SENTENCES = [
  '{organisation} assure cette prestation de {category} pour les structures de la région.',
  'Un premier rendez-vous permet de cadrer le besoin et le calendrier.',
  'Les livrables sont partagés sous une licence libre, sauf demande contraire.',
  "L'intervention se fait sur site ou à distance, seule ou en équipe.",
  'Le tarif est fixé après un diagnostic rapide, sans engagement.',
  'Un suivi de {months} mois est proposé à la fin de la mission.',
  "La prestation s'adapte aux compétences déjà présentes chez le client.",
  'Un compte rendu est envoyé à la fin de chaque étape.',
];

/**
 * mulberry32: a small generator whose sequence only depends on its seed.
 * @param {number} seed
 * @returns {() => number} the next number of the sequence, in [0, 1)
 */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Options given as `--name=value`; an option without value is `true` */
export function parseOptions(args) {
  return Object.fromEntries(
    args.map(arg => {
      const [name, value] = arg.replace(/^--/, '').split(/=(.*)/s);
      return [name, value ?? true];
    }),
  );
}

/**
 * The sizes of an options object, which must be positive integers.
 * @param {object} options - `organisations`, `members` and `offerings` counts
 * @returns {{organisations: number, members: number, offerings: number}}
 */
export function parseSizes(options) {
  const sizes = {};
  for (const [name, value] of Object.entries(DEFAULT_SIZES)) {
    const size = Number(options[name] ?? value);
    if (!Number.isInteger(size) || size < 1) {
      throw new Error(`--${name} must be a positive integer, got ${size}`);
    }
    sizes[name] = size;
  }
  return sizes;
}

/**
 * The seed of an options object, which must be an integer.
 * @param {object} options - the `seed` of the random values
 * @returns {number}
 */
export function parseSeed(options) {
  const seed = Number(options.seed ?? DEFAULT_SEED);
  if (!Number.isInteger(seed)) {
    throw new Error(`--seed must be an integer, got ${seed}`);
  }
  return seed;
}

/** An address without accent nor space, for the addresses of `example.org`. */
function slug(value) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * An offering as a dataspace connector answers for it: the same values, in
 * the shape of the catalogue of such a connector.
 * @param {object} offering - one of the offerings of the directory
 * @returns {object} the dataset of the catalogue of the connector
 */
function connectorDataset(offering) {
  const dataset = {
    '@id': offering['@id'],
    '@type': 'dcat:Dataset',
    'dcterms:title': offering['dct:title'],
  };
  if (offering['dct:description'])
    dataset['dcterms:description'] = offering['dct:description'];
  if (offering['dct:issued'])
    dataset['dcterms:issued'] = offering['dct:issued'];
  dataset['dcterms:publisher'] = offering['dct:publisher'];
  if (offering['dcat:keyword'])
    dataset['dcat:keyword'] = offering['dcat:keyword'];
  const properties = {
    'https://w3id.org/edc/v0.0.1/ns/type': 'service',
    'https://w3id.org/edc/v0.0.1/ns/version': '1.0',
  };
  if (offering.category) properties[CATEGORY] = offering.category;
  dataset.properties = properties;
  dataset['dcat:distribution'] = [
    {
      '@type': 'dcat:Distribution',
      'odrl:hasPolicy': {
        '@id': `${offering['@id']}#policy`,
        '@type': 'odrl:Offer',
        'odrl:permission': { 'odrl:action': { '@id': 'use' } },
        'odrl:prohibition': [],
        'odrl:obligation': { 'odrl:action': { '@id': 'attribute' } },
        assigner: CONNECTOR_PARTICIPANT,
        target: offering['@id'],
      },
    },
  ];
  return dataset;
}

/**
 * The documents of the directory: the containers of the members and of the
 * organisations, the DCAT catalogue of the offerings and the catalogue of the
 * dataspace connector. The ids are relative to the origin which serves them.
 *
 * Values are spread unevenly, as in real life: the members of some
 * organisations and the offerings of some providers are many, some skills and
 * categories are common and others rare. A quarter of the offerings is only
 * available through the dataspace connector.
 *
 * @param {object} options - `organisations`, `members` and `offerings` counts,
 * and the `seed` of the random values
 * @returns {{members: object, organisations: object, catalogue: object,
 * connector: object}} the JSON-LD documents
 */
export function buildDirectory({ organisations, members, offerings, seed }) {
  const random = seededRandom(seed);
  const between = (min, max) => min + Math.floor(random() * (max - min + 1));
  const pick = list => list[Math.floor(random() * list.length)];
  const often = probability => random() < probability;
  /** A value of the list, the first ones being the likelier ones. */
  const pickCommon = list => list[Math.floor(list.length * random() ** SKEW)];
  /** `count` different values of a list. */
  const pickSome = (list, count) => {
    const values = [];
    while (values.length < count && values.length < list.length) {
      const value = pickCommon(list);
      if (!values.includes(value)) values.push(value);
    }
    return values;
  };
  /** A text of one or two sentences, or a long one of several of them. */
  const text = (sentences, values) => {
    const count = often(LONG_TEXT) ? LONG_TEXT_SENTENCES : between(1, 2);
    const chosen = [];
    while (chosen.length < count && chosen.length < sentences.length) {
      const sentence = pick(sentences);
      if (!chosen.includes(sentence)) chosen.push(sentence);
    }
    return chosen
      .map(sentence =>
        sentence.replaceAll(/\{(\w+)\}/g, (_, name) => values[name]),
      )
      .join(' ');
  };

  const names = new Set();
  for (let index = 0; index < organisations; index++) {
    let name;
    let attempts = 0;
    do {
      const suffix = often(0.5) ? ` ${pick(ORGANISATION_SUFFIXES)}` : '';
      name = `${pick(ORGANISATION_PREFIXES)} ${pick(ORGANISATION_CORES)}${suffix}`;
      attempts++;
    } while (names.has(name) && attempts < 100);
    // The words of the names allow a limited number of combinations: beyond
    // them, the number of the organisation tells two of them apart
    names.add(names.has(name) ? `${name} ${index + 1}` : name);
  }
  const organisationList = [...names].map((name, index) => {
    const organisation = {
      '@id': `/organisations/${index + 1}/`,
      '@type': 'foaf:Organization',
      'foaf:name': name,
    };
    organisation.email = `contact-${index + 1}@example.org`;
    if (!often(MISSING.city)) organisation.city = pickCommon(CITIES);
    if (!often(MISSING.sector)) organisation.sector = pickCommon(SECTORS);
    organisation.website = `https://example.org/organisations/${index + 1}`;
    return organisation;
  });

  const memberList = Array.from({ length: members }, (_, index) => {
    const firstName = pick(FIRST_NAMES);
    const lastName = pick(LAST_NAMES);
    const organisation = pickCommon(organisationList);
    const skills = often(MISSING.skills) ? [] : pickSome(SKILLS, between(1, 5));
    const city = often(MISSING.city) ? undefined : pickCommon(CITIES);
    const member = {
      '@id': `/members/${index + 1}/`,
      '@type': 'foaf:Person',
      'foaf:name': `${firstName} ${lastName}`,
    };
    if (!often(MISSING.email))
      member.email = `${slug(firstName)}.${slug(lastName)}@example.org`;
    if (city) member.city = city;
    if (skills.length > 0) member.skills = skills;
    member.organisation = { '@id': organisation['@id'] };
    if (!often(MISSING.text))
      member.description = text(MEMBER_SENTENCES, {
        skill: skills[0] ?? pick(SKILLS),
        other: skills[1] ?? pick(SKILLS),
        years: between(1, 20),
        city: city ?? pickCommon(CITIES),
        organisation: organisation['foaf:name'],
      });
    return member;
  });

  const offeringList = Array.from({ length: offerings }, (_, index) => {
    const provider = pickCommon(organisationList);
    const category = often(MISSING.category)
      ? undefined
      : pickCommon(CATEGORIES);
    const keywords = often(MISSING.keywords)
      ? []
      : pickSome(KEYWORDS, between(1, 5));
    const offering = {
      '@id': `/offerings/${index + 1}`,
      '@type': 'dcat:Dataset',
      'dct:title': `${pick(OFFERING_NOUNS)} ${pick(OFFERING_TOPICS)}`,
    };
    if (!often(MISSING.description))
      offering['dct:description'] = text(OFFERING_SENTENCES, {
        organisation: provider['foaf:name'],
        category: (category ?? 'service').toLowerCase(),
        months: between(1, 12),
      });
    if (category) offering.category = category;
    if (keywords.length > 0) offering['dcat:keyword'] = keywords;
    if (!often(MISSING.date)) {
      const month = String(between(1, 12)).padStart(2, '0');
      const day = String(between(1, 28)).padStart(2, '0');
      offering['dct:issued'] = {
        '@value': `${between(FIRST_YEAR, LAST_YEAR)}-${month}-${day}`,
        '@type': 'xsd:date',
      };
    }
    offering['dct:publisher'] = { '@id': provider['@id'] };
    return offering;
  });

  // Exactly a quarter of the offerings is only available through the
  // connector: which ones is drawn by a shuffle of the seeded random.
  const throughConnector = Array.from(
    { length: offerings },
    (_, index) => index < Math.round(offerings / 4),
  );
  for (let index = offerings - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [throughConnector[index], throughConnector[other]] = [
      throughConnector[other],
      throughConnector[index],
    ];
  }
  const catalogueOfferings = [];
  const connectorOfferings = [];
  for (const [index, offering] of offeringList.entries()) {
    if (throughConnector[index])
      connectorOfferings.push(connectorDataset(offering));
    else catalogueOfferings.push(offering);
  }

  return {
    members: {
      '@context': CONTEXT,
      '@id': '/members/',
      '@type': 'ldp:Container',
      'ldp:contains': memberList,
    },
    organisations: {
      '@context': CONTEXT,
      '@id': '/organisations/',
      '@type': 'ldp:Container',
      'ldp:contains': organisationList,
    },
    catalogue: {
      '@context': CONTEXT,
      '@id': '/catalogue',
      '@type': 'dcat:Catalog',
      'dct:title': 'Service offerings of the directory',
      'dct:description': `${catalogueOfferings.length} offerings generated from seed ${seed}.`,
      'dcat:dataset': catalogueOfferings,
    },
    connector: {
      '@context': CONNECTOR_CONTEXT,
      '@id': CONNECTOR_CATALOGUE,
      '@type': 'dcat:Catalog',
      participantId: CONNECTOR_PARTICIPANT,
      'dcat:dataset': connectorOfferings,
    },
  };
}

/**
 * Writes the documents of a directory, one JSON-LD file for each of them.
 * @param {object} directory - the documents, from `buildDirectory`
 * @param {string} outDir - the directory to write them in
 * @returns {Record<string, string>} the file of each document, by name
 */
export function writeDirectory(directory, outDir) {
  mkdirSync(outDir, { recursive: true });
  const files = {};
  for (const [name, document] of Object.entries(directory)) {
    const file = join(outDir, `${name}.jsonld`);
    writeFileSync(file, JSON.stringify(document));
    files[name] = file;
  }
  return files;
}

// Only when run directly: the server and the specs import the functions.
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseOptions(process.argv.slice(2));
  const outDir = resolve(String(options.out ?? DEFAULT_DIR));
  try {
    const sizes = parseSizes(options);
    const seed = parseSeed(options);
    const started = performance.now();
    const directory = buildDirectory({ ...sizes, seed });
    const files = writeDirectory(directory, outDir);
    const seconds = (performance.now() - started) / 1000;
    console.log(
      `Wrote ${sizes.organisations} organisations, ${sizes.members} members ` +
        `and ${sizes.offerings} offerings (seed ${seed}) to ${outDir} in ` +
        `${seconds.toFixed(1)} s:`,
    );
    for (const [name, file] of Object.entries(files))
      console.log(`  ${name}: ${file}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
