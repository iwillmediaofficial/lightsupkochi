// Static copy of shop details for page chrome (fast, no DB call).
// The editable source of truth for slips is the `shop` row in public.settings.
export const SHOP = {
  name: 'Lights Up Kochi',
  address: 'RAPR 11, Panakkattampilly Road, Anjumuri, Vyttila P.O, Kochi, Kerala 682019',
  phone: '+91 80869 20412',
  whatsapp: '918086920412',
  hours: 'Open 24 hours',
  mapUrl: 'https://maps.google.com/?q=Lights+Up+Kochi+Vyttila',
} as const;
