init -999 python:
    # The desktop loader starts a short-lived provider and exposes only a
    # randomized Windows Named Pipe for the current launch session.
    import os
    import json
    import uuid

    _lumatl_pipe = None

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
                return response.get("text", text)
        except Exception:
            _lumatl_close_pipe()
        return text

    config.say_menu_text_filters.append(lumatl_translate)
    config.replace_text = lumatl_translate
