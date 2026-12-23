# Changelog

What changed for the people who use, run and build on Hestia, per release.

## 0.1.0 (unreleased)

Nothing released yet. The first version is for one person on their own server, or a group that shares one: apps keep encrypted records and files there, in step on all devices.

### New

- **Share a server with others:** with `HESTIA_GROUP=on` an admin invites people by a link or a QR code. Each has a space of their own that nobody else can read, the admin included. Admins can suspend someone at once, or remove them, who then has 30 days to fetch their data before it is deleted. Every such change asks for the admin's password.
- **A forgotten password is no longer the end:** an admin, or `cli.ts link` on the server, makes a link to set a new one. It ends all sign-ins and app accesses of that account and leaves the data, which it cannot open.
- **Back up and restore:** one command puts everything into one file while the server goes on working, another checks whether it is whole, and a third brings it back. After a restore everybody signs in again, a device you had locked out stays out, and devices bring back what the backup lacks if their app is built for it. The README says how. Copying the data folder does none of this.
- **Limit how much each person stores,** for everybody with `HESTIA_SPACE_LIMIT_BYTES`, or for one person on the page "People". Without room nothing new is stored; reading, deleting and signing in go on.
- **A full disk no longer stops the server:** Hestia stores nothing new once less than 256 MiB are free (`HESTIA_DISK_RESERVE_BYTES`), so that people can still sign in, read and delete.
- **See what each app has stored, and delete all of it,** on Hestia's page. With every device and the recovery key lost, the app can so begin anew instead of being locked for good.
- **Change your password** on Hestia's page. Other browsers are signed out; your apps stay connected.
- **Admins see how the server is doing:** how much is free on the disk, and when the last backup was made.
- **Twelve languages,** for Hestia's pages and those of the program at home: English, German, French, Spanish, Italian, Ukrainian, Bulgarian, Japanese, Portuguese (Brazil), Korean, Chinese (Taiwan) and Swahili. The browser's language comes first; another one can be chosen at the foot of each page. No native speaker has read the translations yet.
- **Seventeen colour schemes,** those of Kumbukumbu, one for light and one for dark if you like.
- **Apps can ask how much they have stored,** with `usage()` in `hestia-client`, and learn from the error `full` that there is no room.
- **A link to your app on Hestia's page,** with `HESTIA_APP_URL`.
- **Hestia starts with one command,** `docker compose up`, and you need nothing but Docker. At home it answers your own computer only; on a server with a domain, two lines in `.env` open it to the network with an https certificate it gets by itself. The example app can start along with it.
- **Pages to set up and sign in,** on phones and large screens, light or dark as your system is. Password managers can fill them in. They show the name set in `HESTIA_BRAND_NAME`.
- **Claim a new server:** it prints a setup token at its start, and whoever has it creates the first account. The page says where to find the token.
- **Sign in without showing the server your password** (OPAQUE), for 30 days. Unknown usernames get answers like known ones. The limit is ten attempts a minute from one address and a hundred for one name, so that nobody can lock you out by trying.
- **`HESTIA_PUBLIC_URL` is now required;** the server refuses to start without it, and if the address is not written exactly as browsers write it, it says how. Docker Compose sets it for you. The README lists all settings.
- **You decide which app gets in:** a page shows its exact address, where its data goes and what it may do, and says that nobody has checked its name. If another address already stores data there, it warns that the new one will be able to read and change it. Declining is as easy as allowing. "Allow" waits a moment before it takes an answer, so that nobody can be tricked into it with a double-click.
- **See and remove the apps you have let in,** on Hestia's own page. A removed app can reach nothing more at once, on any device; what it has stored stays. Disconnecting inside an app now ends its access on the server as well.
- **Passwords with accents work from every system,** however it writes them.
- **A browser that refuses cookies** gets told that signing in needs them.
- **Apps connect through OAuth:** with PKCE, and without anyone copying an ID or a secret. An app registers itself, has no rights until you approve it, and is forgotten after 15 minutes if you don't. Its access tokens last ten minutes and reach only its own domain; if a code or a refresh token is used twice, that connection ends. Only a renewal whose answer was lost may be repeated, for a minute.
- **Apps can store records:** up to 100 in one batch, which is written whole or not at all. If another device was faster, the app gets the current record back and nothing is overwritten. A record may have 2 MiB, a batch 4 MiB, and one answer holds at most 16 MiB. The server stores what the app sends without looking inside, and keeps no time for it, except the day of a deletion.
- **Devices learn what others have changed:** an app asks for everything since its last visit and gets each record once, with or without its content. For a first upload it can let the server write whatever is not in conflict.
- **Devices hear of a change at once:** an app with an open line is told within a second that something is new, never what. The line comes back by itself after a bad connection or a sleep, and ends when the app's access ends.
- **Apps can keep wrapped keys on the server,** in up to 100 small labelled packages that may expire, for example to set up a new device. The server cannot open them, and two devices that change one at the same time do not overwrite each other.
- **Lost a device?** An app can end every other access to its data at once, so that only the device in your hand is left. Whoever connects again needs your password.
- **Apps can store files,** up to 1 GiB each, or what `HESTIA_MAX_BLOB_BYTES` says. They travel in parts of up to 5 MiB, and an upload that broke off goes on where it stopped, for a day. Apps can fetch parts of a file, and see the size and the day of everything they have stored.
- **Ready for a public address:** browsers are told to use https only, no neighbouring service can plant a session cookie, and the bundled Caddy speaks nothing older than TLS 1.3, whose key exchange is safe against quantum computers in current browsers. Access tokens are signed with a secret instead of an elliptic curve.
- **Runs behind a Traefik you already have,** from one file and a ready-made image. The README says what to set in Traefik itself.
- **Published images are signed,** and so is the list of everything in them.
- **Slow lines are fine:** an upload may pause for up to a minute, and an app that sends too much is told so.
- **A client library for web apps,** `hestia-client`: it connects an app, renews its access without anyone noticing, also with several tabs open, and writes and reads records. What is too much for any server it refuses before sending it, as `too_large`, and it checks that an answer fits the question. If the server cannot be reached on the way back from allowing an app, a reload tries again. It encrypts everything before it leaves the device, with no way around it; files too. If a server cuts a file short, the library notices, also when an app fetches it in parts. Apps in other repositories can install it from one file.
- **An app notices when somebody else signs in** in the same browser: `space()` in `hestia-client` names whose data the app reaches, the same on all of a person's devices. So it can keep one person's notes from landing in another's account. Each app gets a name of its own, from which nothing else can be read.
- **`hestia-client` works on pages that forbid WebAssembly,** as far as signing in, the key and records go: the app can have the passphrase stretched in a worker with rules of its own.
- **An app that is open learns that it was signed out,** also if it only listens for changes.
- **Your key stays with you.** It is made on your first device and lies locked there, behind a passphrase and, if you want, a passkey. Another device gets it by a code to scan, and a recovery key on paper is the way back when all are lost. The server never has it, and nobody can reset it.
- **One step for a lost device:** it signs out all the others and changes the key, so that they can read nothing new. It also ends every sign-in to Hestia itself, so that whoever has the device cannot let it in again without your password. Removing an app on Hestia's page does the same for all other browsers.
- **Everything about the protection is written down:** [against whom it helps](docs/threat-model.md), [what the server sees](docs/plaintext-declaration.md), and [how to write a client of your own](docs/client-security.md), with a checklist and test vectors.
- **Two security audits of our own:** [of the server and the library](docs/audits/2026-12-23-before-0.1.0-pre.1.md), and [of the home link and both ways of calling the internet](docs/audits/2026-12-23-home-link.md). An independent one has not taken place: for made-up data only.
- **What you delete is gone from the server's disk** within an hour, not just from the list. Backups keep what they have. An app nobody has used for half a year loses its access.
- **An example app,** `examples/notes`: one encrypted note on all your devices. When two of them or a restored backup disagree it asks and overwrites nothing by itself.
- **Home links:** people name their computers at home on Hestia's page and get a code for each. A small program there keeps a line open to Hestia, so no port has to be opened at home. What an app and that computer say to each other is encrypted all the way, and Hestia passes it on without being able to read it. `HESTIA_HOME_LINK=off` leaves it out.
- **Apps can use services at home,** such as Ollama, with `hestia.services()`: ordinary requests with every method, answers that stream, and WebSockets. The libraries of OpenAI, Ollama and MCP only have to be given its `fetch`.
- **The program at home has pages of its own,** which you can open from every device in your network, over HTTPS. There you enter your services, try whether they answer, and link an app by a QR code: you choose what it may use, and see when it was last there. On a machine without a screen `hestia-sidecar link` shows the QR code in the terminal.
- **It runs with Docker or rootless Podman from one small file,** starts again by itself, and keeps its keys encrypted if you want to enter the password after each restart. [The guide](docs/home-link.md) shows how to set it up, also without a screen and without Docker.
- **It tells you what is not fully safe,** why, and how to close it, step by step. If you have switched a protection off, a red sign on every page says so.
- **Other programs on that computer cannot use your session** at its pages, though browsers show them the cookie. And what you remove there, keys included, is overwritten on the disk.
- **Apps can reach APIs that refuse browsers.** Hestia makes the call, once you have allowed the address on your account page, app by app. It sees what passes and keeps nothing. `HESTIA_PROXY=off` leaves it out.
- **Or your computer at home makes these calls,** and Hestia cannot read them. That is how it is as soon as an app is linked with it. You allow the addresses there, and if it is away nothing goes through Hestia instead.
- **Check your server from the command line:** `hestia-probe` signs in to a running Hestia, tries every function and measures how fast they are. It needs no browser, gives its result as JSON on request and says by its exit code whether all is well, so that an agent can run it too. With `--throwaway` it brings its own empty server.
- **Metrics for Prometheus,** if you switch them on: how often each endpoint is asked, how long it takes, and what the server uses. They name nobody and are never on the public address.
- **A playground,** `examples/playground`: one page to try everything the client library offers, with several devices in one browser and a list of every request, so that you can see for yourself what the server gets. It shows the TypeScript behind each part.
- **Tried in three browser engines:** the whole way from setting up to a saved note runs automatically in Chromium, Firefox and WebKit. Safari itself and phones have not been tried yet.
- **The server's files are closed to other users of the machine,** also in a data folder that was open before.
