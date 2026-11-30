# src/routes/console

The signed-in viewer's settings console. The layout's server load redirects
before rendering: an anonymous visitor goes to `/auth` with the console path as
`next`, and any console path the viewer's roles do not offer, including
`/console` itself, goes to the first allowed page. Child pages read the viewer
from the layout query, and their remotes still enforce permissions themselves.
