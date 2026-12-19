"""Errors. Names mirror youtube-transcript-api so existing `except` blocks keep working."""
from __future__ import annotations

from typing import Optional


class StonebridgeError(Exception):
    """Base class for every error this package raises."""


class AuthenticationError(StonebridgeError):
    """Missing or rejected API token."""


class InsufficientCreditError(StonebridgeError):
    """The Apify account has no credit left, or the RapidAPI plan is used up (jobs)."""


# ---- youtube-transcript-api compatible names ---------------------------------

class YouTubeTranscriptApiException(StonebridgeError):
    pass


class CouldNotRetrieveTranscript(YouTubeTranscriptApiException):
    CAUSE_MESSAGE = "Could not retrieve a transcript"

    def __init__(self, video_id: str, cause: Optional[str] = None):
        self.video_id = video_id
        self.cause = cause or self.CAUSE_MESSAGE
        super().__init__(f"Could not retrieve a transcript for the video "
                         f"https://www.youtube.com/watch?v={video_id}! {self.cause}")


class TranscriptsDisabled(CouldNotRetrieveTranscript):
    CAUSE_MESSAGE = "This video has no captions or transcript (or it is private, removed or not yet aired)."


class NoTranscriptFound(CouldNotRetrieveTranscript):
    CAUSE_MESSAGE = "No transcript was found in any of the requested languages."

    def __init__(self, video_id: str, requested_language_codes=(), available_language: Optional[str] = None):
        self.requested_language_codes = list(requested_language_codes)
        self.available_language = available_language
        cause = (f"No transcript in {', '.join(self.requested_language_codes) or 'the requested languages'}."
                 + (f" The video's default transcript is in {available_language}." if available_language else ""))
        super().__init__(video_id, cause)


class InvalidVideoId(CouldNotRetrieveTranscript):
    CAUSE_MESSAGE = "Not a YouTube video URL or 11-character video ID."


class VideoUnavailable(CouldNotRetrieveTranscript):
    CAUSE_MESSAGE = "The video is no longer available."
