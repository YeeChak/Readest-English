import { normalizedLangCode } from '@/utils/lang';
import { getLemmaCandidates } from './lemmatize';

const equivalents = new Map<string, string>();
for (const pair of `colour color
favour favor
favourite favorite
flavour flavor
honour honor
neighbour neighbor
neighbourhood neighborhood
labour labor
behaviour behavior
humour humor
rumour rumor
harbour harbor
armour armor
odour odor
saviour savior
centre center
theatre theater
metre meter
litre liter
fibre fiber
calibre caliber
sombre somber
catalogue catalog
dialogue dialog
analogue analog
monologue monolog
paediatric pediatric
paediatrics pediatrics
encyclopaedia encyclopedia
archaeology archeology
anaemia anemia
aesthetic esthetic
anaesthesia anesthesia
oestrogen estrogen
foetus fetus
manoeuvre maneuver
diarrhoea diarrhea
defence defense
offence offense
licence license
practice practise
grey gray
programme program
judgement judgment
acknowledgement acknowledgment
analyse analyze
paralyse paralyze
organisation organization
traveller traveler
cancelled canceled
cancelling canceling
labelled labeled
labelling labeling
modelled modeled
modelling modeling
fuelled fueled
fuelling fueling
travelled traveled
woollen woolen
counsellor counselor
counselling counseling
signalling signaling
signalled signaled
jewellery jewelry
marvellous marvelous
behavioural behavioral
cheque check
sceptical skeptical
paediatrician pediatrician
orthopaedic orthopedic
haemoglobin hemoglobin
leukaemia leukemia
gynaecology gynecology
oesophagus esophagus
archaeologist archeologist
anaesthetic anesthetic
encyclopaedic encyclopedic
analysed analyzed
analysing analyzing
labourer laborer
honourable honorable
neighbouring neighboring
theatres theaters
kilometre kilometer
centimetre centimeter
meagre meager
epilogue epilog
prologue prolog
travelling traveling`.split('\n')) {
  const [uk, us] = pair.split(' ') as [string, string];
  equivalents.set(uk, us);
  equivalents.set(us, uk);
}

export function spellingVariants(word: string) {
  const result: string[] = [];
  const direct = equivalents.get(word);
  if (direct) result.push(direct);
  const stem = word.replace(/(?:s|ed|ing|ful|less|able)$/, '');
  const other = equivalents.get(stem);
  if (other && stem !== word) result.push(other + word.slice(stem.length));
  if (/i[sz](?:e[ds]?|ing|ation|ations|er[s]?)$/.test(word))
    result.push(
      word.replace(/i([sz])(?=e[ds]?$|ing$|ations?$|ers?$)/, (_, c) => (c === 's' ? 'iz' : 'is')),
    );
  return result;
}

function addRelated(word: string, out: Set<string>) {
  if (word.includes('-')) {
    out.add(word.replaceAll('-', ''));
    out.add(word.replaceAll('-', ' '));
    // Individual fragments of longer expressions (e.g. "in") cause unrelated hits.
    const parts = word.split('-');
    if (parts.length === 2)
      for (const part of parts)
        if (part.length > 1) {
          out.add(part);
          for (const lemma of getLemmaCandidates(part, 'en')) out.add(lemma);
        }
  }
  const base = word.replace(/^(?:un|non)-?(?=[a-z]{3})/, '');
  if (base !== word) out.add(base);
  for (const form of new Set([word, base])) {
    const root = form.replace(/(ness|ment|tion|able)$/, '');
    if (root !== form && root.length >= 3) {
      out.add(root.replace(/i$/, 'y'));
      out.add(root + 'e');
      if (form.endsWith('tion')) out.add(root + 'te');
    }
  }
}

/**
 * Ordered, de-duplicated query variants for a dictionary lookup.
 *
 * A double-click selection in the reader can carry leading/trailing
 * whitespace, and most imported dictionaries store headwords lowercased, so
 * an exact match on the raw selection often misses — e.g. `Hello` or
 * `world ` fail to resolve `hello`/`world`. The DICT/StarDict/slob readers
 * already compare case-insensitively, but case-sensitive formats (mdict) do
 * not. Callers try each candidate in order and keep the first hit.
 *
 * Try the original spelling and its NFC/NFD equivalents with case variants
 * before language-aware lemmas, then repeat with Latin diacritics removed.
 * Probing both Unicode forms handles composed/decomposed dictionary keys
 * without changing the on-disk sort order required by binary-search readers.
 * Folding is only a fallback: `café` must win over `cafe`. Marks in other
 * scripts (e.g. Indic vowels and Japanese voicing) retain their meaning.
 * Returns `[]` for a blank input.
 */
export const buildLookupCandidates = (word: string, lang?: string | null): string[] => {
  const trimmed = word.trim();
  if (!trimmed) return [];
  const candidates = new Set<string>();
  const addVariants = (spelling: string) => {
    const lower = spelling.toLowerCase();
    const variants = [
      spelling,
      lower,
      spelling.charAt(0).toUpperCase() + lower.slice(1),
      spelling.toUpperCase(),
    ];
    for (const variant of variants) candidates.add(variant);
    for (const form of ['NFC', 'NFD'] as const) {
      for (const variant of variants) candidates.add(variant.normalize(form));
    }
    for (const lemma of getLemmaCandidates(lower.normalize('NFC'), lang)) {
      candidates.add(lemma);
      candidates.add(lemma.normalize('NFD'));
    }
  };
  addVariants(trimmed);
  const folded = trimmed
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC');
  if (folded !== trimmed.normalize('NFC')) addVariants(folded);
  if ((normalizedLangCode(lang) || 'en') === 'en' && /^[a-z-]+$/i.test(folded)) {
    const forms = [...candidates].filter((w) => w === w.toLowerCase());
    for (const form of forms) for (const variant of spellingVariants(form)) candidates.add(variant);
    for (const form of forms) addRelated(form, candidates);
  }
  return [...candidates];
};
