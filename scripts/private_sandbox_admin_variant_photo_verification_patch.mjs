function replaceExactly(source, before, after, label) {
  const occurrences = source.split(before).length - 1;
  if (occurrences !== 1) {
    throw new Error(`Private Sandbox variant-photo patch ${label}: expected one source anchor, found ${occurrences}`);
  }
  return source.replace(before, after);
}

export function patchPrivateSandboxAdminVariantPhotoVerification(source) {
  return replaceExactly(
    String(source),
    'const missing=Object.keys(files).filter(key=>!String(savedByKey.get(key)?.image_path||\'\').trim());',
    'const expectedByKey=new Map((Array.isArray(variants)?variants:[]).map(v=>[variantKey(normalizeVariantText(v.color),normalizeVariantText(v.size)),imageObjectKey(v.image_path)]));const missing=Object.keys(files).filter(key=>{const expected=expectedByKey.get(key)||"";const persisted=imageObjectKey(savedByKey.get(key)?.image_path);return !expected||!persisted||persisted!==expected;});',
    'saved photo must match the exact uploaded variant path'
  );
}
