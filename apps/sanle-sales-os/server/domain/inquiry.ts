const RULES: { label: string; pattern: RegExp }[] = [
  { label: "报价或价格", pattern: /quote|quotation|price|fob|cif|报价/i },
  { label: "要资料或样品", pattern: /sample|data sheet|catalogue|catalog|样品|规格书/i },
  { label: "板材或规格", pattern: /\bmm\b|thickness|fiber cement|fibre cement|calcium silicate|板|厚度|硅酸钙|纤维水泥/i },
  { label: "潮湿、虫蚁、防火或外墙", pattern: /humid|wet room|wet area|termite|fire|cladding|exterior|防潮|防霉|白蚁|防火|外墙|湿区/i },
  { label: "第二供应源", pattern: /second (factory|mill|source|supplier)|factory backup|backup (factory|mill)|备选|第二家/i },
  { label: "地面材料", pattern: /inorganic floor|spc|ceramic tile|地板|瓷砖/i },
]

/** 规则命中只说明像询盘。一律标待核实，不自动回复。 */
export function detectInquiry(text: string): { inquiry: boolean; hits: string[] } {
  const hits = RULES.filter((rule) => rule.pattern.test(text)).map((rule) => rule.label)
  return { inquiry: hits.length > 0, hits }
}
