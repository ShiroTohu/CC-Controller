"""Logging configuration."""

import logging
import sys
from opentelemetry import trace
from app.core.config import get_settings

settings = get_settings()


class HideAuthQueries(logging.Filter):
    def filter(self, record):
        if (
            record.name == "uvicorn.access"
            and isinstance(record.args, tuple)
            and len(record.args) == 5
        ):
            values = list(record.args)
            if isinstance(values[2], str) and values[2].startswith("/api/v1/auth/"):
                values[2] = values[2].split("?", 1)[0]
                record.args = tuple(values)
        return True


class TraceCorrelation(logging.Filter):
    """Correlate existing application logs; do not export log bodies to OTLP."""

    def filter(self, record):
        context = trace.get_current_span().get_span_context()
        record.trace_id = format(context.trace_id, "032x") if context.is_valid else "-"
        record.span_id = format(context.span_id, "016x") if context.is_valid else "-"
        return True


def setup_logging():
    """Configure application logging."""
    log_level = logging.DEBUG if settings.debug else logging.INFO

    handler = logging.StreamHandler(sys.stdout)
    handler.addFilter(TraceCorrelation())
    log_format = "%(asctime)s - %(name)s - %(levelname)s - %(message)s"
    if settings.otel_enabled:
        log_format += " trace_id=%(trace_id)s span_id=%(span_id)s"
    logging.basicConfig(level=log_level, format=log_format, handlers=[handler])
    logging.getLogger("uvicorn.access").addFilter(HideAuthQueries())
    logging.getLogger("authlib").setLevel(logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)

    # Set specific loggers
    logging.getLogger("sqlalchemy.engine").setLevel(
        logging.INFO if settings.debug else logging.WARNING
    )


def get_logger(name: str) -> logging.Logger:
    """Get a logger instance."""
    return logging.getLogger(name)
