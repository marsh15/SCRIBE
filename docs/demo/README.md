# The recording in the README

`demo.gif` and `demo.mp4` show the app itself, recorded by `scripts/record-demo.ts` from a copy that runs on one computer. `demo-poster.jpg` is a frame of it, and `share-copy.txt` a caption for a post.

| What you see | What it is |
|---|---|
| Interface, upload, search, citations, the page of the PDF, the check of each sentence | The app, with its production build and its Python service |
| The answer | Written for the recording. Its last sentence says the opposite of the policy on purpose, so that the check has something to find |
| The models for chat, embeddings and checking | The [stand-ins of the local copy](../scribe2/local-journey.md#what-is-real-and-what-is-replaced). They compare words |
| The documents | Three policies of Northwind Logistics, a company invented for the test documents (`fixtures/corpus`) |

So the recording shows how Scribe works. It does not show how good or how fast real answers are, and it is not a recording of the deployed site. Say so wherever you use it. The recording of the deployment is still to be made: [demo script](../scribe2/demo-script.md).

## Record it again

After a change to the interface:

```bash
PORT=3100 npm run local -- --prod           # in one terminal
PORT=3100 npx tsx scripts/record-demo.ts    # in another; needs ffmpeg, and deletes what is in the local copy
```

The script stops with an error when the answer, the marks or the opened pages are not the expected ones. Watch the result before you commit it.
