# Local-first reader

Initialize the repository submodules before building. From this directory run
`docker compose up --build -d` and open http://127.0.0.1:3000.
The browser stores the library locally. Configure WebDAV or S3 in Settings on
each device to synchronize books. Configure AI and speech providers in the app.

The server runs without accounts. Keep the default loopback binding when using
private API keys. Anyone with access to the service can use its configured
translation proxy. The optional environment variables are in `.env.example`.

For development, use
`docker compose -f compose.yaml -f compose.dev.yaml up --build`.
