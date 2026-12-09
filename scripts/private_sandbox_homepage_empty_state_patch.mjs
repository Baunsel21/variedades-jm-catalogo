export function patchPrivateSandboxHomepageEmptyState(source) {
  const marker = "    shell.editors.append(settings, banners, categories, sections);";
  const replacement = `    const homepageData = state.data && typeof state.data === 'object' ? state.data : {};
    const availableProductIds = new Set(productOptions().map(row => String(row.id)));
    const hasConfiguredHomepageContent =
      (Array.isArray(homepageData.banners) && homepageData.banners.some(row =>
        row?.active === true && Boolean(
          safeHttpsUrl(row.image_url) || safeHttpsUrl(row.mobile_image_url) || safeVideoUrl(row.video_url)
        ))) ||
      (Array.isArray(homepageData.categories) && homepageData.categories.some(row =>
        row?.active === true && Boolean(safeHttpsUrl(row.image_url)))) ||
      (Array.isArray(homepageData.sections) && homepageData.sections.some(row =>
        row?.active === true && Array.isArray(row.product_ids) &&
        row.product_ids.some(id => availableProductIds.has(String(id)))));
    if (!hasConfiguredHomepageContent) {
      const emptyState = element('section');
      emptyState.className = 'homepage-admin-card homepage-admin-unconfigured';
      emptyState.setAttribute('role', 'status');
      const heading = element('h3', 'La portada aún no está configurada');
      const explanation = element('p', 'Todavía no hay banners con medios válidos, mosaicos de categorías con imagen ni secciones con productos existentes en el catálogo comercial. Agrega imágenes HTTPS y selecciona productos vigentes del catálogo; después guarda y vuelve a cargar para confirmar que los cambios quedaron persistidos.');
      explanation.className = 'homepage-admin-preview-note';
      const warning = element('p', 'Esta vista administrativa no crea productos ni imágenes de demostración. El catálogo DEMO permanece exclusivo del Preview aislado y no se mezcla con la tienda comercial.');
      warning.className = 'homepage-admin-preview-note';
      emptyState.append(heading, explanation, warning);
      shell.editors.append(emptyState);
    }
    shell.editors.append(settings, banners, categories, sections);`;
  if (source.split(marker).length - 1 !== 1) {
    throw new Error('Homepage editor render anchor must exist exactly once; refusing to patch');
  }
  return source.replace(marker, replacement);
}
