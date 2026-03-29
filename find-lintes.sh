#!/bin/bash

FILE="docs/search_candidate.json"
TARGET_INDEX="$1"

awk -v target="$TARGET_INDEX" '
{
    prev = line
    line = $0

    # détecte : { suivi de "title"
    if (prev ~ /^[[:space:]]*{\s*$/ && line ~ /"title"[[:space:]]*:/) {
        count++

        if (count == target) {
            start = NR - 1
        } else if (count == target + 1) {
            end = NR - 2
            print "Start line:", start
            print "End line:", end
            exit
        }
    }
}

END {
    if (count == target && end == 0) {
        print "Start line:", start
        print "End line:", NR
    }
}
' "$FILE"