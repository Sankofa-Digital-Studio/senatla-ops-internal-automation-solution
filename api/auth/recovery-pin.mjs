export default function handler(_req, res) {
  res.status(410).json({ error: 'PIN recovery has been retired. Request a one-time recovery code from your administrator.' });
}
