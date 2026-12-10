/**
 * Customised Appearance: brand the tenant and the Universal Login experience.
 *  - Tenant settings (friendly name, logo, support email)
 *  - Branding colours + logo
 *  - Universal Login theme (create or update the default theme)
 *  - Login screen custom text (merged with any existing copy)
 */

const DEFAULT_THEME = {
  borders: {
    button_border_radius: 8,
    button_border_weight: 1,
    buttons_style: 'rounded',
    input_border_radius: 8,
    input_border_weight: 1,
    inputs_style: 'rounded',
    show_widget_shadow: true,
    widget_border_weight: 0,
    widget_corner_radius: 12,
  },
  colors: {
    base_focus_color: '#635dff',
    base_hover_color: '#000000',
    body_text: '#1e212a',
    error: '#d03c38',
    header: '#1e212a',
    icons: '#65676e',
    input_background: '#ffffff',
    input_border: '#c9cace',
    input_filled_text: '#000000',
    input_labels_placeholders: '#65676e',
    links_focused_components: '#635dff',
    primary_button: '#635dff',
    primary_button_label: '#ffffff',
    secondary_button_border: '#c9cace',
    secondary_button_label: '#1e212a',
    success: '#13a688',
    widget_background: '#ffffff',
    widget_border: '#c9cace',
  },
  fonts: {
    body_text: { bold: false, size: 87.5 },
    buttons_text: { bold: false, size: 100 },
    font_url: '',
    input_labels: { bold: false, size: 100 },
    links: { bold: true, size: 87.5 },
    links_style: 'normal',
    reference_text_size: 16,
    subtitle: { bold: false, size: 87.5 },
    title: { bold: true, size: 150 },
  },
  page_background: { background_color: '#000000', background_image_url: '', page_layout: 'center' },
  widget: {
    header_text_alignment: 'center',
    logo_height: 52,
    logo_position: 'center',
    logo_url: '',
    social_buttons_layout: 'bottom',
  },
};

export function buildTheme(brand, existing) {
  const base = existing ? structuredClone(existing) : structuredClone(DEFAULT_THEME);
  delete base.themeId; // read-only, rejected by PATCH/POST (additionalProperties: false)
  const p = brand.primaryColor;
  base.displayName = `${brand.name} theme`;
  Object.assign(base.colors, {
    primary_button: p,
    base_focus_color: p,
    links_focused_components: p,
  });
  Object.assign(base.page_background, { background_color: brand.backgroundColor, page_layout: 'center' });
  base.widget.logo_url = brand.logoUrl || '';
  base.widget.logo_position = brand.logoUrl ? 'center' : 'none';
  return base;
}

export async function applyBranding(client, settings) {
  const { brand } = settings;

  await client.patch('/tenants/settings', {
    friendly_name: brand.name,
    ...(brand.logoUrl && { picture_url: brand.logoUrl }),
    ...(brand.supportEmail && { support_email: brand.supportEmail }),
  });

  await client.patch('/branding', {
    colors: { primary: brand.primaryColor, page_background: brand.backgroundColor },
    ...(brand.logoUrl && { logo_url: brand.logoUrl }),
  });

  let themeId;
  let existing = null;
  try {
    existing = await client.get('/branding/themes/default');
  } catch (err) {
    if (err.status !== 404) throw err;
  }
  if (existing?.themeId) {
    themeId = existing.themeId;
    await client.patch(`/branding/themes/${themeId}`, buildTheme(brand, existing));
  } else {
    themeId = (await client.post('/branding/themes', buildTheme(brand))).themeId;
  }

  let customText = {};
  try {
    customText = (await client.get('/prompts/login/custom-text/en')) || {};
  } catch (err) {
    if (err.status !== 404) throw err;
  }
  await client.put('/prompts/login/custom-text/en', {
    ...customText,
    login: {
      ...(customText.login || {}),
      title: `Welcome to ${brand.name}`,
      description: `${brand.tagline}. Log in to continue.`,
    },
  });

  return { brandName: brand.name, primaryColor: brand.primaryColor, themeId };
}
