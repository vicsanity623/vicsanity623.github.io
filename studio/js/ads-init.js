// Initialise the single AdSense unit ("MP3Finished") in the studio banner strip.
// Kept in an external file (not inline) because the studio's Content-Security-Policy
// only allows scripts from 'self' + the Google ad origins, so an inline <script> would
// be blocked. This is the standard AdSense queue push; the loader drains it whether the
// async loader has loaded yet or not.
(window.adsbygoogle = window.adsbygoogle || []).push({});
