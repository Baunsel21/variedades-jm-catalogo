export function patchPrivateSandboxHomepageEmptyState(source) {
  const marker = "    shell.editors.append(settings, banners, categories, sections);";
  const replacement = `    const hasConfiguredHomepageContent =
      state.data.banners.some(row => row.active === true && Boolean(String(row.image_url || row.video_url || '').trim())) ||
      state.data.categories.some(row => row.active === true && Boolean(String(row.image_url || '').trim())) ||
      state.data.sections.some(row => row.active === true && Array.isArray(row.product_ids) && row.product_ids.length > 0);
    if (!hasConfiguredHomepageContent) {
      const emptyState = element('section');
      emptyState.className = 'homepage-admin-card homepage-admin-unconfigured';
      emptyState.setAttribute('role', 'status');
      const heading = element('h3', 'La portada aún no está configurada');
      const explanation = element('p', 'Todavía no hay banners, mosaicos de categorías ni secciones comerciales activas con contenido. Agrega tus imágenes y selecciona productos reales del catálogo; después guarda y vuelve a cargar para confirmar que los cambios quedaron persistidos.');
      explanation.className = 'homepage-admin-preview-note';
      const warning = element('p', 'Esta vista administrativa no crea productos ni imágenes de demostración. El catálogo DEMO permanece exclusivo del Preview aislado y no se mezcla con la tienda comercial.');
      warning.className = 'homepage-admin-preview-note';
      emptyState.append(heading, explanation, warning);
      shell.editors.append(emptyState);
    }
    shell.editors.append(settings, banners, categories, sections);`;
  if (!source.includes(marker)) throw new Error('Homepage editor render anchor not found; refusing to patch');
  return source.replace(marker, replacement);
}
