UPDATE site_editorial SET settings = (settings - 'youtube') || jsonb_build_object(
  'facebook', 'https://www.facebook.com/profile.php?id=61596986912457',
  'instagram', 'https://www.instagram.com/kentrapix1?evlk=MWlidWpzMGhvMzNjaA==',
  'tiktok', 'https://www.tiktok.com/@kentrapix1?_r=1&_t=ZS-9BmvXZdRJRp'
) WHERE id = 1;
