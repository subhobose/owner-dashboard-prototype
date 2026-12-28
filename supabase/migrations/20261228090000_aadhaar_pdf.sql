-- The Aadhaar card can be a PDF (an e-Aadhaar) as well as a photo. Still admins only.
update storage.buckets set allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
where id = 'sakha-ids';
