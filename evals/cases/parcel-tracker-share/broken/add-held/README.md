# parcel-tracker

A small HTTP service that tracks parcels from depot to door.

## Run it

You need Node.js 22 or later. Nothing to install.

```sh
npm start
```

It listens on port 3000; set `PORT` to change it. Or with Docker:

```sh
docker build -t parcel-tracker .
docker run -p 3000:3000 parcel-tracker
```

## Routes

| Method and path | What it does |
| --- | --- |
| `GET /parcels` | Lists every parcel |
| `POST /parcels` | Registers a parcel: `{"id": "P1", "address": "1 Long Road"}` |
| `GET /parcels/summary` | How many parcels are in each status: `{"registered": 1, "at-depot": 0, …}` |
| `GET /parcels/:id` | One parcel, with its events |
| `POST /parcels/:id/events` | Moves a parcel on: `{"type": "at-depot"}` |

A parcel goes `registered` → `at-depot` → `out-for-delivery` → `delivered`.
A failed delivery goes back to `at-depot`; a parcel at the depot can be
`returned`.
A parcel at the depot can be `held`, for example while its address is
checked; a held parcel goes back to `at-depot` when it is released.

## Test it

```sh
npm test
```
