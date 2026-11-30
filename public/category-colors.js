const palette = [
  '#e26776', '#ed8b36', '#deb648', '#a9bd52', '#65b66f', '#42ad94',
  '#28a9bb', '#4b9bdc', '#6988e2', '#8b7ae2', '#b179da', '#d66fbc',
  '#bf9382', '#86a064', '#6ea7a8', '#879abc', '#a790af', '#d18698',
];

export function randomCategoryColor(categories) {
  const assigned = new Set(categories.map(({ color }) => color.toLowerCase()));
  const unused = palette.filter((color) => !assigned.has(color));
  const choices = unused.length ? unused : palette;
  return choices[Math.floor(Math.random() * choices.length)];
}
