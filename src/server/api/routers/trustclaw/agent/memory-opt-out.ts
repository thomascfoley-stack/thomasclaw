// Every run reads and writes memory unless the user said otherwise. Incognito
// is the standing switch; this is the per-request one: "answer without
// memory", "don't save this". It turns memory off for the whole request, so
// only a clear request counts: "I don't remember this", "fix the memory leak"
// and "don't save it as a PDF" never do. What it misses is up to the model,
// which is told to leave out whatever it was asked not to save.

// The many ways of typing the same words, as one.
function plain(text: string): string {
  return (
    text
      .toLowerCase()
      // Phones type curly apostrophes and quotes.
      .replace(/[‘’ʼ´`′]/g, "'")
      .replace(/[“”„«»]/g, '"')
      .replace(/[*_~]/g, "")
      // A new line or an emoji ends a sentence, and a dash is a comma.
      .replace(/\n|\p{Extended_Pictographic}/gu, " . ")
      .replace(/\p{Emoji_Modifier}|\u200d|\ufe0f/gu, "")
      .replace(/(?:^|\s)[-–—]+\s|[–—]/g, ", ")
      .replace(/\s+/g, " ")
      .replace(/ (?=[.,])/g, "")
      .replace(/\b(do|does|should|must|need)(?: not|nt)\b/g, "$1n't")
      .replace(/\b(don't|never) ever\b/g, "$1")
      .replace(/\b(?:pls|plz)\b/g, "please")
      .replace(/\bu\b/g, "you")
      .replace(/\bur\b/g, "your")
      .trim()
  );
}

const any = (...words: string[]) => `(?:${words.join("|")})`;
const START = "(?:^|[.!?,:;] )";

// "Memory" must end the clause or lead into a connective, which keeps
// compound nouns ("memory leak", "memory usage") from matching.
const MEMORY =
  "(?:any of )?(?:(?:your|the|my|any|all) )?(?:hydra(?:db)? )?(?:memory|memories)" +
  String.raw`(?= ?(?:$|[.,;:!?)\]]|(?:for|on|to|this|here|today|please|and|but|or|at all|just|when|while|now)\b))`;

const oneOrMore = (verb: string) =>
  `${verb}(?:(?:(?:,? or|,| and)? | ?/ ?)${verb})*`;
const SAVE = oneOrMore(
  "(?:save|store|memori[sz]e|remember|keep|log|record|(?:write|note) down)",
);
const SAVED = oneOrMore(
  "(?:saved|stored|memori[sz]ed|remembered|kept|logged|recorded|written down)",
);

// What was said here. Anything else ("this file", "my draft") is a thing of
// theirs, which has nothing to do with memory.
const SAID = any(
  "(?:(?:any|all) of )?(?:this|that|it|these|those)(?: (?:last )?(?:conversation|chat|message|info|information|details?|stuff|one|part|numbers?|secret))?",
  "the above",
  "(?:what|anything|everything) i (?:just |have )?(?:said|say|told you|tell you|wrote|write|shared?|mentioned)(?: here)?",
  "my (?:(?:home|email|personal|private|medical|health|bank|credit|card|phone) )*(?:name|address|number|pin|password|passcode|email|birthday|age|salary|ssn|card|info|information|details|data|diagnosis|location|secrets?)",
  "anything",
);
const THIS = String.raw`(?<what>${SAID}\b)`;

// The ways of asking. An order needs somebody to give it to: after "my apps",
// "don't save this" is about the apps.
const ask = (words: string) => ({
  words: new RegExp(words, "g"),
  order: false,
});
const order = (words: string) => ({
  words: new RegExp(words, "g"),
  order: true,
});
const FORMS = [
  // Not to use memory.
  order(
    `\\b(?:don't|never) (?:use|check|search|read|consult|access|pull from|look (?:at|in|into)(?! the\\b)) ${MEMORY}`,
  ),
  order(`\\b(?:ignore|skip) ${MEMORY}`),
  ask(`\\bwithout (?:using|checking) ${MEMORY}`),
  ask(`\\bwithout (?=your )${MEMORY}`),
  ask(
    `(?:^|[.!?] |\\b(?:answer|reply|respond|do|try)(?: (?:this|that|it|one|me|again))* )without ${MEMORY}`,
  ),
  ask(`${START}no memory,? please\\b`),
  // Not to put something there.
  order(
    `\\b(?:don't|never) (?:add|put|commit|keep|save|store) ${SAID} (?:to|in|into) ${MEMORY}`,
  ),
  order(`\\b(?:keep|leave) ${SAID} out of ${MEMORY}`),
  ask(`${START}not for ${MEMORY}`),
  // "Don't save this".
  order(`\\b(?<not>don't|never) (?<verb>${SAVE}) ${THIS}`),
  order(`\\b(?:don't|never) (?:write|note) ${THIS} down`),
  // The same, said more politely.
  ask(`\\bi don't (?:want|need) you to ${SAVE} ${THIS}`),
  ask(`\\bi don't want ${THIS} (?:to be )?${SAVED}`),
  ask(
    `\\bi(?:'?d| would) (?:rather|prefer)(?: it)?(?: that| if)? you (?:don't|didn't|not) ${SAVE} ${THIS}`,
  ),
  ask(`\\b(?:want|need|asked|asking) you (?:to not|not to) ${SAVE} ${THIS}`),
  ask(
    `\\b(?:make|be) sure (?:(?:that )?you don't|to not|not to) ${SAVE} ${THIS}`,
  ),
  ask(
    `\\b(?:can|could|would|will) you (?:please (?:not|don't)|not(?! remember)) ${SAVE} ${THIS}`,
  ),
  ask(
    `\\b(?:no need to|you (?:don't (?:need|have) to|needn't|shouldn't|mustn't)) ${SAVE} ${THIS}`,
  ),
  ask(`${THIS} (?:shouldn't|mustn't|doesn't need to) be ${SAVED}`),
  // Taking it back.
  ask(`\\bforget (?:that )?i (?:just |ever )?(?:said|told you) ${THIS}`),
  ask(`\\bforget ${THIS} after(?:wards)?`),
  ask(`(?:${START}|\\bthis is )off the record(?= ?(?:$|[.,:;!]))`),
];

// What can follow "don't save this": the end, or words that don't say which
// thing ("this contact") or where ("it as a PDF", "that in my notes app").
const ENDS = new RegExp(
  String.raw`^ ?(?:$|[^\p{L}\p{N} ]|\d+[.)] |` +
    any(
      "please|ok|okay|thanks|thank you|lol|ever|anywhere|at all|either|about",
      "but|(?:and|or)(?! (?:we|you)\\b)|because|cause|cuz|since|just",
      "i|my|it's|its|he|she|this is|that's",
      "what|who|how|where|can|could",
      `(?:to|in|into) ${MEMORY}`,
    ) +
    String.raw`\b)`,
  "u",
);

// Words about the words: "when I said don't save this", "what does don't save
// this do", "Tell Ana: don't save this".
const MENTIONED =
  /\b(?:(?:why|if|when|whether|how come|does|mean|means|called)|(?:say|says|said|saying|tell|tells|told|write|writes|wrote|type|typed)(?: (?:the |my )?[\p{L}']+)?) $/u;
const FOR_OTHERS =
  /(?:^|\b(?:please|to|i|you|and) )(?:tell(?! you)|say|translate|write|draft|reply|text|message|email|post|ask)\b[^.!?]*(?::|\bthat) $/;

// How a message can begin before it comes to the point.
const OPENING =
  "(?:please|just|actually|also|and|but|so|then|now|oh|wait|hey|hi|hello|claw|btw|by the way|one more thing|private|secret|sensitive|confidential|personal)";
const ANSWER =
  "(?:ok|okay|yes|yeah|yep|no|nope|lol|well|sorry|thanks|thank you)";
const ONLY_OPENING = new RegExp(`^(?:${OPENING}\\b[ ,:]*)*$`);
const BEGINNING = new RegExp(`^(?:(?:${OPENING}|${ANSWER})\\b[ ,:]*)+`);

// Who doesn't save it: "you don't save this", "my phone", "some apps".
const PERSON =
  /\b(?:i|(?<!thank )you|we|they|he|she|who|which|that|people)(?: (?:just|still|also|usually|often|really|always|certainly|definitely))? $/;
const THING =
  /^\p{L}+ $|(?:^|\b(?:if|when|why|because|do|does|and|but|so) )(?:(?:the|my|your|our|their|his|her) (?:\p{L}+|\p{L}+ \p{L}+s)|(?:these|those|most|some|many|all) (?:\p{L}+ )?(?:\p{L}+s|people)) $/u;

// "It" is the picture or the mail in "send it now, don't save it".
const MADE =
  /\b(?:send|print|show|draft|reply|open|make(?! sure)|create|write|edit|change|export|download|convert|translate|generate|upload)\b/;

// "Don't remember that" is also what people say who forgot it. They go on to
// ask, and leave out the "I": "met him twice, don't remember that".
const ASKS =
  /^[^.!;]*(?:\?|\b(?:what|who|when|where|which|why|how|remind|sorry)\b)|\b(?:what|who|when|where|which|how)\b[^.!?]*\b(?:was|is|were|are) (?:it|that|this|he|she|they)\b|\bremind me\b/;
const NO_SUBJECT = /^(?:been|saw|met|went|read|heard|tried|had)\b/;
const PRIVATE =
  /\b(?:private|secret|confidential|sensitive|personal|between us)\b/;

function isToForget(
  never: boolean,
  what: string,
  sentence: string,
  clause: string,
  after: string,
): boolean {
  if (/\bplease $/.test(clause)) return true;
  if (never || /^(?:my\b|anything$)/.test(what) || ASKS.test(after)) {
    return false;
  }
  if (!/^ ?(?:$|[^\p{L}\p{N} ]|(?:ok|please|thanks|or)\b)/u.test(after)) {
    return false;
  }
  if (ONLY_OPENING.test(sentence) || PRIVATE.test(sentence)) return true;
  return (
    /^(?:and )?$/.test(clause) &&
    /\bthis$/.test(what) &&
    sentence.replace(BEGINNING, "") !== "" &&
    !NO_SUBJECT.test(sentence)
  );
}

function isMeant(message: string, match: RegExpMatchArray, isOrder: boolean) {
  const start = match.index ?? 0;
  const end = start + match[0].length;
  const before = message.slice(0, start);
  const after = message.slice(end, end + 200);
  // What comes before it in the same sentence, and since the last comma.
  const sentence = before.slice(-300).replace(/^.*[.!?;]["')]* /, "");
  const clause = sentence.replace(/^.*[,:([]/, "").trimStart();

  const quoted =
    before.split('"').length % 2 === 0 || /(?:^|[ (])'$/.test(before);
  if (quoted || MENTIONED.test(clause) || FOR_OTHERS.test(sentence)) {
    return false;
  }
  if (
    isOrder &&
    (PERSON.test(clause) || THING.test(clause.replace(BEGINNING, "")))
  ) {
    return false;
  }

  const { what, verb, not } = match.groups ?? {};
  if (!what) return true;
  if (!ENDS.test(after)) return false;
  const never = not === "never";
  if (never && what === "anything") return false;
  if (
    /\bit$/.test(what) &&
    MADE.test(sentence + after.replace(/[.!?;] .*/, ""))
  ) {
    return false;
  }
  return (
    verb !== "remember" || isToForget(never, what, sentence, clause, after)
  );
}

export function memoryOptOut(text: string): boolean {
  const message = plain(text);
  return FORMS.some((form) =>
    [...message.matchAll(form.words)].some((match) =>
      isMeant(message, match, form.order),
    ),
  );
}
