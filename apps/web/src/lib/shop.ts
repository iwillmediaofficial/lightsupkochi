// Static copy of shop details for page chrome (fast, no DB call).
// The editable source of truth for slips is the `shop` row in public.settings.
export const SHOP = {
  name: 'Lights Up Kochi',
  address: 'RAPR 11, Panakkattampilly Road, Anjumuri, Vyttila P.O, Kochi, Kerala 682019',
  phone: '+91 80869 20412',
  whatsapp: '918086920412',
  hours: 'Open 24 hours',
  mapUrl: 'https://maps.app.goo.gl/Ed8ZDszf4e6Yqrhb9',
  geo: { lat: 9.9815382, lng: 76.3142478 },
  social: {
    facebook: 'https://www.facebook.com/p/Lights-Up-KOCHI-100064500411014/',
    instagram: 'https://www.instagram.com/lights_up_kochi/',
    instagramHandle: '@lights_up_kochi',
  },
} as const;
