/** Remove trailing characters in one reverse pass, with no regex backtracking. */
export function trimTrailingCharacters(value: string, characters: string): string {
  let end = value.length;
  while (end > 0 && characters.includes(value[end - 1])) end--;
  return value.slice(0, end);
}
