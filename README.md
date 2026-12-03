# Volleyball Site

## Local development

1. Copy `.env.example` to `.env.local`.
2. Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` in `.env.local` to private values.
3. Run `npm install`, then `npm start`.
4. Open `http://127.0.0.1:5500/admin/`.

For deployment, configure `ADMIN_USERNAME` and `ADMIN_PASSWORD` in the hosting provider's environment settings. Do not commit `.env.local` or put credentials in source code.
