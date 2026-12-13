"""More YouTube data: search, comments, video details, channel details and channel transcripts.

Each function runs one Stonebridge Actor on Apify, waits for it to finish and returns its rows.
Rows are plain dicts with the Actor's field names (camelCase), so they drop straight into
pandas, JSON or a database.
"""
from __future__ import annotations

from typing import TYPE_CHECKING, Any, Dict, Iterable, List, Optional, Sequence, Union

from ._client import Client

if TYPE_CHECKING:  # pragma: no cover
    from . import Transcript

ACTORS = {
    "transcripts": "stonebridgeapi~youtube-transcript-api",
    "channel_transcripts": "stonebridgeapi~youtube-channel-transcripts",
    "search": "stonebridgeapi~youtube-search-scraper",
    "comments": "stonebridgeapi~youtube-comments-scraper",
    "video_details": "stonebridgeapi~youtube-video-details-scraper",
    "channels": "stonebridgeapi~youtube-channel-scraper",
}

Strs = Union[str, Iterable[str]]
Lang = Union[str, Sequence[str], None]


def _list(values: Strs) -> List[str]:
    if isinstance(values, str):
        values = [values]
    return [str(v).strip() for v in values if v is not None and str(v).strip()]


def _lang(language: Lang) -> Optional[str]:
    if not language:
        return None
    return language if isinstance(language, str) else ", ".join(language)


def search(
    queries: Strs,
    max_results: int = 20,
    *,
    sort_by: Optional[str] = None,
    upload_date: Optional[str] = None,
    duration: Optional[str] = None,
    include_shorts: Optional[bool] = None,
    only_with_captions: Optional[bool] = None,
    only_live: Optional[bool] = None,
    only_creative_commons: Optional[bool] = None,
    include_transcripts: bool = False,
    transcript_language: Lang = None,
    transcript_format: Optional[str] = None,
    max_charge_usd: Optional[float] = None,
    token: Optional[str] = None,
    client: Optional[Client] = None,
) -> List[Dict[str, Any]]:
    """Search YouTube. One row per video: query, rank, videoId, url, title, channelName, viewCount,
    durationSeconds, publishedTimeText, isShort, ... With include_transcripts=True each row also has
    transcriptStatus and transcript.

    sort_by: "relevance" or "views". upload_date: "hour", "today", "week", "month", "year".
    duration: "short" (under 4 min), "medium" (4 to 20), "long" (over 20).
    Price: $1.50 per 1,000 results, plus $2 per 1,000 transcripts when they are on.
    """
    q = _list(queries)
    if not q:
        return []
    return (client or Client(token=token)).call(ACTORS["search"], {
        "queries": q,
        "maxResultsPerQuery": max_results,
        "sortBy": sort_by,
        "uploadDate": upload_date,
        "duration": duration,
        "includeShorts": include_shorts,
        "onlyWithCaptions": only_with_captions,
        "onlyLive": only_live,
        "onlyCreativeCommons": only_creative_commons,
        "includeTranscripts": include_transcripts or None,
        "transcriptLanguage": _lang(transcript_language),
        "transcriptFormat": transcript_format,
    }, max_charge_usd)


def comments(
    videos: Strs,
    max_comments: int = 100,
    *,
    sort_by: Optional[str] = None,
    include_replies: bool = False,
    max_replies_per_comment: Optional[int] = None,
    max_charge_usd: Optional[float] = None,
    token: Optional[str] = None,
    client: Optional[Client] = None,
) -> List[Dict[str, Any]]:
    """Comments (and optionally replies) on one or more videos. One row per comment: videoId,
    commentId, text, author, likeCount, replyCount, publishedTimeText, isPinned, isHearted, isReply,
    parentCommentId, commentUrl, ...

    max_comments counts per video, replies included. sort_by: "top" or "newest".
    Price: $1 per 1,000 comments.
    """
    v = _list(videos)
    if not v:
        return []
    return (client or Client(token=token)).call(ACTORS["comments"], {
        "videos": v,
        "maxComments": max_comments,
        "sortBy": sort_by,
        "includeReplies": include_replies or None,
        "maxRepliesPerComment": max_replies_per_comment,
    }, max_charge_usd)


def video_details(
    videos: Strs,
    *,
    max_videos_per_source: int = 100,
    include_transcripts: bool = False,
    transcript_language: Lang = None,
    transcript_format: Optional[str] = None,
    max_charge_usd: Optional[float] = None,
    token: Optional[str] = None,
    client: Optional[Client] = None,
) -> List[Dict[str, Any]]:
    """Details of videos, or of every video on a channel or playlist link. One row per video:
    status, title, description, channelName, channelSubscriberCount, viewCount, likeCount,
    commentCount, publishDate, durationSeconds, hashtags, ...

    Price: $1.50 per 1,000 videos (+$2 per 1,000 transcripts when they are on).
    """
    v = _list(videos)
    if not v:
        return []
    return (client or Client(token=token)).call(ACTORS["video_details"], {
        "videos": v,
        "maxVideosPerSource": max_videos_per_source,
        "includeTranscripts": include_transcripts or None,
        "transcriptLanguage": _lang(transcript_language),
        "transcriptFormat": transcript_format,
    }, max_charge_usd)


def channels(
    channels: Optional[Strs] = None,
    *,
    search_queries: Optional[Strs] = None,
    max_channels_per_query: int = 20,
    include_latest_videos: bool = False,
    max_latest_videos: int = 10,
    max_charge_usd: Optional[float] = None,
    token: Optional[str] = None,
    client: Optional[Client] = None,
) -> List[Dict[str, Any]]:
    """Details of YouTube channels, from links, @handles, channel IDs or video links (you get the
    video's channel), or found by keyword with search_queries. One row per channel: status,
    channelId, handle, title, url, description, subscriberCount, subscriberCountText, videoCount,
    viewCount, joinedDate, country, isVerified, isOfficialArtist, avatarUrl, bannerUrl,
    links [{title, url}], hasBusinessEmail, keywords, foundBy, source, searchRank, ...

    viewCount and videoCount are exact. subscriberCount is rounded the way YouTube shows it
    (21.5M becomes 21500000) and None when the channel hides it. hasBusinessEmail only says whether
    the channel has one; the email itself is never returned.
    max_channels_per_query: channels per keyword, in YouTube's order (up to 500).
    include_latest_videos adds latestVideos (up to max_latest_videos per channel, at most 100), free.
    Price: $1 per 1,000 channels. Channels that are not found or terminated are free.
    """
    c = _list(channels or [])
    q = _list(search_queries or [])
    if not c and not q:
        return []
    return (client or Client(token=token)).call(ACTORS["channels"], {
        "channels": c or None,
        "searchQueries": q or None,
        "maxChannelsPerQuery": max_channels_per_query if q else None,
        "includeLatestVideos": include_latest_videos or None,
        "maxLatestVideos": max_latest_videos if include_latest_videos else None,
    }, max_charge_usd)


get_channels = channels


def channel_transcripts(
    channels: Strs,
    max_videos: int = 20,
    language: Lang = None,
    *,
    output_format: str = "text",
    fallback_to_default: Optional[bool] = None,
    include_chapters: Optional[bool] = None,
    max_charge_usd: Optional[float] = None,
    token: Optional[str] = None,
    client: Optional[Client] = None,
) -> List["Transcript"]:
    """Every transcript from one or more channels or playlists, newest first. Returns Transcript
    objects, the same as get_transcripts(). Channel links: https://www.youtube.com/@name (add
    /videos, /shorts or /streams for one tab), /channel/UC..., or a playlist link.

    Price: $2 per 1,000 transcripts. Listing and videos without captions are free.
    """
    from . import Transcript

    v = _list(channels)
    if not v:
        return []
    items = (client or Client(token=token)).call(ACTORS["channel_transcripts"], {
        "videos": v,
        "maxVideosPerSource": max_videos,
        "language": _lang(language),
        "outputFormat": output_format,
        "fallbackToDefault": fallback_to_default,
        "includeChapters": include_chapters,
    }, max_charge_usd)
    return [Transcript.from_item(it) for it in items]
