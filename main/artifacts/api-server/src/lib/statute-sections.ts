export function explicitStatuteSections(question: string): { title: string; section: string }[] | null {
  const titles: Record<string, string> = {
    BNSS: "Bharatiya Nagarik Suraksha Sanhita",
    "BHARATIYA NAGARIK SURAKSHA SANHITA": "Bharatiya Nagarik Suraksha Sanhita",
    BNS: "Bharatiya Nyaya Sanhita",
    "BHARATIYA NYAYA SANHITA": "Bharatiya Nyaya Sanhita",
    BSA: "Bharatiya Sakshya Adhiniyam",
    "BHARATIYA SAKSHYA ADHINIYAM": "Bharatiya Sakshya Adhiniyam",
    "CONSUMER PROTECTION ACT": "Consumer Protection Act, 2019",
    "CPA 2019": "Consumer Protection Act, 2019",
  };
  const act = Object.keys(titles).map(key => key.replaceAll(" ", "\\s+")).join("|");
  const statute = "(" + act + ")\\b(?:\\s*,?\\s*(\\d{4})\\b)?";
  const label = "\\b(?:sections?|secs?\\.?)\\s+";
  const number = "\\d{1,3}[a-z]?\\b(?:\\s*\\(\\w+\\))*";
  const list = label + "(" + number + "(?:\\s*(?:,\\s*(?:and\\s+)?|and\\s+|&)\\s*" + number + ")*)";
  const forward = new RegExp(list + "\\s+(?:of\\s+(?:the\\s+)?)?" + statute, "gi");
  const reverse = new RegExp("\\b" + statute + "\\s*[:,]?\\s*" + list, "gi");
  const sections: { title: string; section: string }[] = [];
  function add(refs: string, name: string, year?: string) {
    const title = titles[name.toUpperCase().replace(/\s+/g, " ")];
    if (year && year !== (title.includes("Consumer Protection Act") ? "2019" : "2023")) return false;
    for (const part of refs.split(/,|\band\b|&/i)) {
      const section = part.trim().match(/^\d{1,3}[a-z]?/i)?.[0].toUpperCase();
      if (!section || sections.length >= 5) return false;
      sections.push({ title, section });
    }
    return true;
  }
  for (const [, refs, name, year] of question.matchAll(forward)) {
    if (!add(refs, name, year)) return null;
  }
  for (const [, name, year, refs] of question.matchAll(reverse)) {
    if (!add(refs, name, year)) return null;
  }
  // Never treat a range as a request for its first section alone.
  if (new RegExp(label + number + "\\s*(?:[-–—]|to\\b)\\s*\\d", "i").test(question)) return null;
  return sections;
}
