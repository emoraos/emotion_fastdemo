const fieldNames = ['visual', 'audio', 'text', 'combined'];
const headingFields = {
  '视觉': 'visual', '音频': 'audio', '文本': 'text', '综合': 'combined',
  visual: 'visual', audio: 'audio', text: 'text', combined: 'combined',
  overall: 'combined', integrated: 'combined', synthesis: 'combined'
};

function textValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function splitText(explanation) {
  const text = textValue(explanation).replace(/\r\n?/g, '\n');
  const sections = Object.fromEntries(fieldNames.map(key => [key, new Set()]));
  // Headings may start a line or follow a sentence on the same line.
  // Keep that sentence's punctuation in the preceding section.
  const headings = [...text.matchAll(/(^|[\n。；;.!?！？])[ \t]*(?:#{1,6}[ \t]+|[-*•][ \t]+)?(?:\*\*|__)?(视觉|音频|文本|综合|visual|audio|text|combined|overall|integrated|synthesis)[ \t]*(?:(?:\*\*|__)[ \t]*)?[:：][ \t]*(?:(?:\*\*|__)[ \t]*)?/gimu)];
  if (!headings.length) {
    if (text) sections.combined.add(text);
  } else {
    const introduction = text.slice(0, headings[0].index + headings[0][1].length).trim();
    if (introduction) sections.combined.add(introduction);
    for (const [index, heading] of headings.entries()) {
      const next = headings[index + 1];
      const end = next ? next.index + next[1].length : text.length;
      const content = text.slice(heading.index + heading[0].length, end).trim();
      if (content) sections[headingFields[heading[2].toLowerCase()]].add(content);
    }
  }
  return Object.fromEntries(fieldNames.map(key => [key, [...sections[key]].join('\n\n')]));
}

export function explanationFields(member) {
  const explanation = member?.explanation;
  const structured = explanation && typeof explanation === 'object' && !Array.isArray(explanation) ? explanation : {};
  const parsed = splitText(explanation);
  return Object.fromEntries(fieldNames.map(key => [key, textValue(structured[key]) || textValue(member?.[key]) || parsed[key]]));
}
