# Screen recording

Android devices can record their screen into MP4 files, from the UI or over the REST API.
The recording runs on the device itself (`screenrecord`), so it does not depend on anyone
watching the screen in a browser, and works the same for autotests.

## How it works

- `screenrecord` stops by itself after 3 minutes, so a longer recording is a chain of
  segments, each a playable MP4. They are kept in `/data/local/tmp` until the recording stops.
- On stop, the device finishes the current segment (SIGINT, so the file is complete), uploads
  every segment to the storage unit and removes them from the device. The answer lists the
  links, oldest first.
- A recording stops by itself at its maximum duration (30 minutes by default, at most 2 hours).
  Call stop afterwards to get the files.
- A recording still running when the user releases the device is discarded and its files are
  removed, so it never reaches the next user.
- A protected screen (`FLAG_SECURE`) records as black or not at all; stop then answers
  `Nothing was recorded`.

## UI

Dashboard → Device Buttons → Screen recording: the button starts the recording, and the same
button stops it. The links to the segments appear below it once they are uploaded.

## REST API

Take the device first (`POST /api/v1/user/devices`). Only the user who holds the device, or an
admin, can record it.

```bash
# Start: bitRate in bits per second (default 4000000, at most 20000000),
# maxDuration in seconds (default 1800, at most 7200). Both are optional.
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"bitRate": 4000000, "maxDuration": 600}' \
  https://rehub.example.com/api/v1/devices/$SERIAL/recording

# Stop: waits until the segments are uploaded (up to 10 minutes)
curl -X DELETE -H "Authorization: Bearer $TOKEN" \
  https://rehub.example.com/api/v1/devices/$SERIAL/recording
# {"success":true,"description":"Recorded",
#  "files":[{"href":"/s/blob/<id>/<serial>-<time>-1.mp4","name":"<serial>-<time>-1.mp4"}]}
```


## Keeping the files

The links point at the storage unit. The temporary storage (`stf storage-temp`) removes a file
10 minutes after it was last read, the same as for screenshots: download the video soon after
the stop, or run the S3 storage (`stf storage-s3`) to keep it.

A 3-minute segment at the default bit rate is about 90 MB; lower `bitRate` for long recordings.
