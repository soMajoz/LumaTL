init -999 python:
    # The desktop loader starts a short-lived provider and exposes only a
    # randomized Windows Named Pipe for the current launch session.
    import os
    import json
    import uuid
    from collections import OrderedDict

    _lumatl_pipe = None
    _lumatl_translation_cache = OrderedDict()
    _lumatl_translation_cache_limit = 4096

    _lumatl_font_replacements = [
        ("BRLNSR.TTF", "DejaVuSans.ttf"),
        ("BRLNSB.TTF", "DejaVuSans-Bold.ttf"),
        ("BRLNSDB.TTF", "DejaVuSans-Bold.ttf"),
    ]
    for _lumatl_original_font, _lumatl_cyrillic_font in _lumatl_font_replacements:
        config.font_replacement_map[_lumatl_original_font, False, False] = (_lumatl_cyrillic_font, False, False)
        config.font_replacement_map[_lumatl_original_font, True, False] = ("DejaVuSans-Bold.ttf", False, False)
        config.font_replacement_map[_lumatl_original_font, False, True] = (_lumatl_cyrillic_font, False, True)
        config.font_replacement_map[_lumatl_original_font, True, True] = ("DejaVuSans-Bold.ttf", False, True)

    def _lumatl_open_pipe():
        global _lumatl_pipe
        if _lumatl_pipe is not None:
            return _lumatl_pipe
        pipe_name = os.environ.get("LUMATL_PIPE_NAME", "")
        session_token = os.environ.get("LUMATL_SESSION_TOKEN", "")
        if not pipe_name.startswith("\\\\.\\pipe\\") or not session_token:
            return None
        try:
            _lumatl_pipe = open(pipe_name, "r+b", buffering=0)
            hello = {
                "protocol": 1,
                "type": "hello",
                "session_token": session_token,
            }
            _lumatl_pipe.write((json.dumps(hello, ensure_ascii=False) + "\n").encode("utf-8"))
            hello_ack = json.loads(_lumatl_pipe.readline().decode("utf-8"))
            ready = json.loads(_lumatl_pipe.readline().decode("utf-8"))
            if hello_ack.get("protocol") != 1 or hello_ack.get("type") != "hello_ack":
                raise ValueError("LumaTL provider handshake was rejected")
            if ready.get("protocol") != 1 or ready.get("type") != "ready":
                raise ValueError("LumaTL provider did not become ready")
            return _lumatl_pipe
        except Exception:
            _lumatl_close_pipe()
            return None

    def _lumatl_close_pipe():
        global _lumatl_pipe
        if _lumatl_pipe is not None:
            try:
                _lumatl_pipe.close()
            except Exception:
                pass
        _lumatl_pipe = None

    def lumatl_translate(text):
        if not text:
            return text
        if text in _lumatl_translation_cache:
            _lumatl_cached = _lumatl_translation_cache.pop(text)
            _lumatl_translation_cache[text] = _lumatl_cached
            return _lumatl_cached
        session_token = os.environ.get("LUMATL_SESSION_TOKEN", "")
        pipe = _lumatl_open_pipe()
        if pipe is None:
            return text
        try:
            request = {
                "protocol": 1,
                "type": "translate",
                "session_token": session_token,
                "request_id": uuid.uuid4().hex,
                "text": text,
            }
            pipe.write((json.dumps(request, ensure_ascii=False) + "\n").encode("utf-8"))
            response = json.loads(pipe.readline().decode("utf-8"))
            if response.get("protocol") == 1 and response.get("type") == "translation":
                translated = response.get("text", text)
                _lumatl_translation_cache[text] = translated
                if len(_lumatl_translation_cache) > _lumatl_translation_cache_limit:
                    _lumatl_translation_cache.popitem(last=False)
                return translated
        except Exception:
            _lumatl_close_pipe()
        return text

    def _lumatl_replace_text(text):
        _lumatl_translated = lumatl_translate(text)
        try:
            if isinstance(_lumatl_translated, unicode):
                return _lumatl_translated.encode("utf-8")
        except NameError:
            pass
        return _lumatl_translated

    config.say_menu_text_filter = _lumatl_replace_text
    config.replace_text = _lumatl_replace_text
