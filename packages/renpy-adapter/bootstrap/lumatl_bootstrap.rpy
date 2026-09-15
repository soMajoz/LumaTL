init -999 python:
    # MVP bridge: the desktop loader starts the local provider before Ren'Py.
    # Production Windows builds replace this request with a named-pipe client.
    import os
    import urllib.request
    import urllib.parse

    def lumatl_translate(text):
        if not text:
            return text
        pipe_name = os.environ.get("LUMATL_PIPE_NAME", "lumatl-dev")
        try:
            body = urllib.parse.urlencode({"text": text}).encode("utf-8")
            request = urllib.request.Request("http://127.0.0.1/" + pipe_name + "/translate", data=body)
            return urllib.request.urlopen(request, timeout=0.35).read().decode("utf-8")
        except Exception:
            return text

    config.say_menu_text_filters.append(lumatl_translate)
    config.replace_text = lumatl_translate
