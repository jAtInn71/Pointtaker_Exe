import json

with open("graph.json", "r", encoding="utf-8") as f:
    data = json.load(f)

# Build a mapping from node id to label
id_to_label = {node["id"]: node["label"] for node in data["nodes"]}

edges = []
for link in data["links"]:
    src = id_to_label.get(link["source"], link["source"])
    tgt = id_to_label.get(link["target"], link["target"])
    # Escape special Mermaid chars
    src = src.replace('"', '\\"')
    tgt = tgt.replace('"', '\\"')
    edges.append(f'    "{src}" --> "{tgt}"')

print("graph TD;")
for edge in edges:
    print(edge)