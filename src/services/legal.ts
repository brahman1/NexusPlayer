function publicLegalUrl(value: string | undefined) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null;
  } catch { return null; }
}

// Do not send customers to the previous private, unauthenticated-401 website.
// Only configure these after verifying public access; offline notices stay available.
export const LEGAL_URLS = {
  privacy: publicLegalUrl(process.env.EXPO_PUBLIC_PRIVACY_URL),
  terms: publicLegalUrl(process.env.EXPO_PUBLIC_TERMS_URL),
} as const;

export const OPEN_MEDIA_CREDITS = [
  {
    title: 'Big Buck Bunny',
    author: 'Blender Foundation / Blender Institute',
    license: 'Creative Commons Attribution 3.0',
    url: 'https://peach.blender.org/about/',
  },
  {
    title: 'Elephants Dream',
    author: 'Blender Foundation / Orange Open Movie Project',
    license: 'Creative Commons Attribution 2.5',
    url: 'https://orange.blender.org/',
  },
  {
    title: 'Sintel',
    author: 'Blender Foundation / Durian Open Movie Project',
    license: 'Creative Commons Attribution 3.0',
    url: 'https://durian.blender.org/about/',
  },
] as const;
export const PUBLISHER = { name: 'Brainfor', country: 'France', supportEmail: 'contact@brainfor.net' } as const;

