-- The site moved to its own domain: links in emails now point to www.lightsupkochi.com.
update public.settings
   set value = to_jsonb('https://www.lightsupkochi.com'::text)
 where key = 'site_url';
